export interface AppCandidate {
    readonly id: string;
    readonly name: string;
    readonly keywords: readonly string[];
    /** The desktop file's `GenericName`, such as "Web Browser", or null when it has none. */
    readonly genericName: string | null;
    readonly executable: string | null;
}

/**
 * How well a result matched the typed text; lower is better. The order is documented in
 * docs/architecture.md section 6.1, and every source that places a result by match (apps,
 * commands) uses it, so their results merge by tier (section 6.4).
 */
export enum Tier {
    NamePrefix,
    NameWordStart,
    NameSubstring,
    Keyword,
    GenericName,
    Executable,
    // Word by word, so after every tier of a whole match.
    NameWordStarts,
    NameWords,
    FieldWords,
    // An app's action, found by typing (section 7.5), after every match of an app or command.
    AppAction,
}

interface Ranked {
    readonly app: AppCandidate;
    readonly tier: Tier;
    readonly foldedName: string;
    readonly used: number;
}

/** An app that matched, with the tier of its best match. */
export interface RankedApp {
    readonly app: AppCandidate;
    readonly tier: Tier;
}

/** Lowercases and strips accents, so "Café" and "cafe" compare equal. */
export function fold(text: string): string {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** A typed query, folded and trimmed, whole and word by word. */
export interface Query {
    readonly whole: string;
    /** The different words, or none for a query of one word, which matches only as a whole. */
    readonly words: readonly string[];
}

/** A query to mark as one text only: a search provider's terms, or a clipboard search. */
export function wholeQuery(query: string): Query {
    return { whole: fold(query).trim(), words: [] };
}

/** Folds, trims and splits a query at white space, once per search. */
export function parseQuery(query: string): Query {
    const { whole } = wholeQuery(query);
    const typed = whole.split(/\s+/u);
    return { whole, words: typed.length > 1 ? [...new Set(typed)] : [] };
}

export function isWordChar(char: string): boolean {
    return /[\p{L}\p{N}]/u.test(char);
}

function wordStartIndex(text: string, query: string): number {
    let from = text.indexOf(query);
    while (from !== -1) {
        if (from === 0 || !isWordChar(text.charAt(from - 1))) {
            return from;
        }
        from = text.indexOf(query, from + 1);
    }
    return -1;
}

/** Where a query occurs in a text: at its start, at the start of a word, or anywhere. */
export type Place = 'prefix' | 'word-start' | 'substring';

interface Found {
    readonly index: number;
    readonly place: Place;
}

/**
 * The best place where `query` occurs in `text`, both folded already, and its index: the
 * start, else the first word start, else the first occurrence. Null when `text` lacks it.
 */
export function findQuery(text: string, query: string): Found | null {
    if (text.startsWith(query)) {
        return { index: 0, place: 'prefix' };
    }
    const wordStart = wordStartIndex(text, query);
    if (wordStart !== -1) {
        return { index: wordStart, place: 'word-start' };
    }
    const index = text.indexOf(query);
    return index === -1 ? null : { index, place: 'substring' };
}

/** How the words of a query match an item, from best to worst. */
export type WordMatch = 'word-starts' | 'name' | 'fields';

/**
 * How every one of `words` occurs: each at the start of a word of `name`, each anywhere in
 * `name`, or each in `name` or one of `fields`. All are folded. Null when a word occurs in
 * none of them, or without words.
 */
export function matchWords(
    words: readonly string[],
    name: string,
    fields: readonly string[],
): WordMatch | null {
    if (words.length === 0) return null;
    if (words.every((word) => wordStartIndex(name, word) !== -1)) return 'word-starts';
    if (words.every((word) => name.includes(word))) return 'name';
    const texts = [name, ...fields];
    return words.every((word) => texts.some((text) => text.includes(word))) ? 'fields' : null;
}

function basename(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
}

function nameTier(place: Place): Tier {
    switch (place) {
        case 'prefix':
            return Tier.NamePrefix;
        case 'word-start':
            return Tier.NameWordStart;
        case 'substring':
            return Tier.NameSubstring;
    }
}

function wordTier(match: WordMatch): Tier {
    switch (match) {
        case 'word-starts':
            return Tier.NameWordStarts;
        case 'name':
            return Tier.NameWords;
        case 'fields':
            return Tier.FieldWords;
    }
}

function tierOf(query: Query, name: string, app: AppCandidate): Tier | null {
    const { whole, words } = query;
    const found = findQuery(name, whole);
    if (found !== null) {
        return nameTier(found.place);
    }
    const keywords = app.keywords.map(fold);
    if (keywords.some((keyword) => keyword.includes(whole))) {
        return Tier.Keyword;
    }
    // NOTE: desktop_key_match_category in gio/gdesktopappinfo.c (GLib tag 2.90.2) ranks
    // GenericName (4) right after Keywords (3), so it takes the tier after Keyword.
    const genericName = app.genericName === null ? null : fold(app.genericName);
    if (genericName?.includes(whole) === true) {
        return Tier.GenericName;
    }
    const executable = app.executable === null ? null : fold(basename(app.executable));
    if (executable?.includes(whole) === true) {
        return Tier.Executable;
    }
    const fields = [...keywords, genericName, executable].filter((field) => field !== null);
    const match = matchWords(words, name, fields);
    return match === null ? null : wordTier(match);
}

function compare(a: Ranked, b: Ranked): number {
    if (a.tier !== b.tier) {
        return a.tier - b.tier;
    }
    if (a.used !== b.used) {
        return a.used < b.used ? -1 : 1;
    }
    if (a.foldedName !== b.foldedName) {
        return a.foldedName < b.foldedName ? -1 : 1;
    }
    if (a.app.id === b.app.id) {
        return 0;
    }
    return a.app.id < b.app.id ? -1 : 1;
}

/**
 * The place of each app in the order of use, the most used first, by id. An app it does not
 * hold has no use counted (docs/architecture.md section 6.6).
 */
export type AppUse = ReadonlyMap<string, number>;

// Best first: by tier, use, folded name and id.
function inOrder(ranked: Ranked[]): RankedApp[] {
    return ranked.sort(compare).map(({ app, tier }) => ({ app, tier }));
}

/** The apps that match `query` with their tiers, best first, at most `limit` of them. */
export function rankApps(
    query: string,
    apps: readonly AppCandidate[],
    limit: number,
    use: AppUse = new Map(),
): RankedApp[] {
    const parsed = parseQuery(query);
    if (parsed.whole === '') {
        return [];
    }
    const ranked: Ranked[] = [];
    for (const app of apps) {
        const foldedName = fold(app.name);
        const tier = tierOf(parsed, foldedName, app);
        if (tier !== null) {
            const used = use.get(app.id) ?? Infinity;
            ranked.push({ app, tier, foldedName, used });
        }
    }
    return inOrder(ranked).slice(0, Math.max(0, limit));
}

/** The apps that `tierFor` gives a tier by their name, in the order of `rankApps`. */
export function rankAppsBy(
    tierFor: (name: string) => Tier | null,
    apps: readonly AppCandidate[],
    use: AppUse = new Map(),
): RankedApp[] {
    const ranked = apps.flatMap((app): Ranked[] => {
        const tier = tierFor(app.name);
        if (tier === null) return [];
        const used = use.get(app.id) ?? Infinity;
        return [{ app, tier, foldedName: fold(app.name), used }];
    });
    return inOrder(ranked);
}

/** The items whose name matches `query`, best first, by the name tiers of section 6.1. */
export function rankNamed<T extends { readonly name: string }>(
    query: string,
    items: readonly T[],
): { readonly item: T; readonly tier: Tier }[] {
    const candidates: AppCandidate[] = items.map((item, index) => ({
        id: String(index),
        name: item.name,
        keywords: [],
        genericName: null,
        executable: null,
    }));
    return rankApps(query, candidates, Infinity).flatMap(({ app, tier }) => {
        const item = items[Number(app.id)];
        return item === undefined ? [] : [{ item, tier }];
    });
}

/** A part of a displayed text in UTF-16 indices, from `start` up to but not including `end`. */
export interface TextRange {
    readonly start: number;
    readonly end: number;
}

interface FoldedText {
    readonly text: string;
    // For each UTF-16 unit of `text`, the range of the original character it comes from.
    readonly starts: readonly number[];
    readonly ends: readonly number[];
}

// A character that folds to nothing, such as a combining accent in a name stored in NFD, joins
// the range of the character before it, so a base letter and its accent stay together.
function extendOverMark(ends: number[], from: number, to: number): void {
    for (let unit = ends.length - 1; unit >= 0 && ends[unit] === from; unit -= 1) {
        ends[unit] = to;
    }
}

// NOTE: folding a name gives the same length as folding each character alone: in toLowerCase
// only U+0130 lengthens (Unicode SpecialCasing.txt), and NFD has split it already.
function foldWithMap(original: string): FoldedText {
    const starts: number[] = [];
    const ends: number[] = [];
    let at = 0;
    for (const char of original) {
        const end = at + char.length;
        const length = fold(char).length;
        if (length === 0) extendOverMark(ends, at, end);
        for (let unit = 0; unit < length; unit += 1) {
            starts.push(at);
            ends.push(end);
        }
        at = end;
    }
    return { text: fold(original), starts, ends };
}

// The best place of `query` in the folded text, as a range of the original one, if any.
function rangeIn(map: FoldedText, query: string): TextRange[] {
    const found = findQuery(map.text, query);
    if (found === null) return [];
    const start = map.starts[found.index];
    const end = map.ends[found.index + query.length - 1];
    return start === undefined || end === undefined ? [] : [{ start, end }];
}

// Sorts the ranges and joins those that overlap or touch.
function mergeRanges(ranges: readonly TextRange[]): TextRange[] {
    const merged: TextRange[] = [];
    for (const range of ranges.toSorted((a, b) => a.start - b.start)) {
        const last = merged.at(-1);
        if (last === undefined || range.start > last.end) {
            merged.push(range);
        } else {
            merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
        }
    }
    return merged;
}

/**
 * The parts of `text` that `query` matches, in `text`'s own UTF-16 indices, found the way
 * the name and title ranks find them (docs/architecture.md section 5.2): the whole query, or
 * else each of its words that the text holds. A source passes the `Query` it parsed for the
 * search, so the query is not folded again for each result.
 */
export function matchRanges(text: string, query: string | Query): TextRange[] {
    const { whole, words } = typeof query === 'string' ? parseQuery(query) : query;
    if (whole === '') {
        return [];
    }
    const map = foldWithMap(text);
    const ranges = rangeIn(map, whole);
    if (ranges.length > 0) return ranges;
    return mergeRanges(words.flatMap((word) => rangeIn(map, word)));
}

/** A piece of a displayed text, matched or not, in order. */
export interface TextPiece {
    readonly text: string;
    readonly matched: boolean;
}

/** Cuts `text` at `ranges`, which are sorted and do not overlap, into pieces in order. */
export function splitRanges(text: string, ranges: readonly TextRange[]): TextPiece[] {
    const pieces: TextPiece[] = [];
    let at = 0;
    for (const { start, end } of ranges) {
        if (start > at) pieces.push({ text: text.slice(at, start), matched: false });
        if (end > start) pieces.push({ text: text.slice(start, end), matched: true });
        at = Math.max(at, end);
    }
    if (at < text.length) pieces.push({ text: text.slice(at), matched: false });
    return pieces;
}
