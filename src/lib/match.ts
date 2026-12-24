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
}

interface Ranked {
    readonly app: AppCandidate;
    readonly tier: Tier;
    readonly foldedName: string;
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

function isWordChar(char: string): boolean {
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

function tierOf(query: string, name: string, app: AppCandidate): Tier | null {
    const found = findQuery(name, query);
    if (found !== null) {
        return nameTier(found.place);
    }
    if (app.keywords.some((keyword) => fold(keyword).includes(query))) {
        return Tier.Keyword;
    }
    // NOTE: desktop_key_match_category in gio/gdesktopappinfo.c (GLib tag 2.90.2) ranks
    // GenericName (4) right after Keywords (3), so it takes the tier after Keyword.
    if (app.genericName !== null && fold(app.genericName).includes(query)) {
        return Tier.GenericName;
    }
    if (app.executable !== null && fold(basename(app.executable)).includes(query)) {
        return Tier.Executable;
    }
    return null;
}

function compare(a: Ranked, b: Ranked): number {
    if (a.tier !== b.tier) {
        return a.tier - b.tier;
    }
    if (a.foldedName !== b.foldedName) {
        return a.foldedName < b.foldedName ? -1 : 1;
    }
    if (a.app.id === b.app.id) {
        return 0;
    }
    return a.app.id < b.app.id ? -1 : 1;
}

/** Returns the apps that match `query` with their tiers, best first, at most `limit` of them. */
export function rankApps(query: string, apps: readonly AppCandidate[], limit: number): RankedApp[] {
    const folded = fold(query).trim();
    if (folded === '') {
        return [];
    }
    const ranked: Ranked[] = [];
    for (const app of apps) {
        const foldedName = fold(app.name);
        const tier = tierOf(folded, foldedName, app);
        if (tier !== null) {
            ranked.push({ app, tier, foldedName });
        }
    }
    ranked.sort(compare);
    return ranked.slice(0, Math.max(0, limit)).map(({ app, tier }) => ({ app, tier }));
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

/**
 * The part of `text` that `query` matches, in `text`'s own UTF-16 indices, found the way
 * the name and title ranks find it (docs/architecture.md section 5.2). Empty when the folded
 * text does not contain the folded, trimmed query.
 */
export function matchRanges(text: string, query: string): TextRange[] {
    const folded = fold(query).trim();
    if (folded === '') {
        return [];
    }
    const map = foldWithMap(text);
    const found = findQuery(map.text, folded);
    if (found === null) {
        return [];
    }
    const start = map.starts[found.index] ?? text.length;
    const end = map.ends[found.index + folded.length - 1] ?? text.length;
    return [{ start, end }];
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
