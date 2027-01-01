import {
    findQuery,
    fold,
    matchWords,
    parseQuery,
    type Place,
    type Query,
    type WordMatch,
} from './match.js';

export interface WindowCandidate {
    readonly id: string;
    readonly title: string;
    /** The desktop id of the app that owns the window, or null when no app is known. */
    readonly appId: string | null;
    /** The name of the app that owns the window, or null when no app is known. */
    readonly appName: string | null;
    /** The keywords of the app that owns the window, empty when no app is known. */
    readonly appKeywords: readonly string[];
    /** The generic name of the app that owns the window, such as "Web Browser", or null. */
    readonly appGenericName: string | null;
    /** Position in the most-recently-used list, 0 for the most recent window. */
    readonly mru: number;
}

// Lower is better. The order is documented in docs/architecture.md section 6.2.
const enum Tier {
    TitlePrefix,
    TitleWordStart,
    TitleSubstring,
    AppName,
    AppKeyword,
    AppGenericName,
    TitleWordStarts,
    TitleWords,
    FieldWords,
}

interface Ranked<W extends WindowCandidate> {
    readonly window: W;
    readonly tier: Tier;
}

function titleTier(place: Place): Tier {
    switch (place) {
        case 'prefix':
            return Tier.TitlePrefix;
        case 'word-start':
            return Tier.TitleWordStart;
        case 'substring':
            return Tier.TitleSubstring;
    }
}

function wordTier(match: WordMatch): Tier {
    switch (match) {
        case 'word-starts':
            return Tier.TitleWordStarts;
        case 'name':
            return Tier.TitleWords;
        case 'fields':
            return Tier.FieldWords;
    }
}

function tierOf(query: Query, title: string, window: WindowCandidate): Tier | null {
    const { whole, words } = query;
    const found = findQuery(title, whole);
    if (found !== null) {
        return titleTier(found.place);
    }
    const appName = window.appName === null ? null : fold(window.appName);
    if (appName?.includes(whole) === true) {
        return Tier.AppName;
    }
    const keywords = window.appKeywords.map(fold);
    if (keywords.some((keyword) => keyword.includes(whole))) {
        return Tier.AppKeyword;
    }
    const genericName = window.appGenericName === null ? null : fold(window.appGenericName);
    if (genericName?.includes(whole) === true) {
        return Tier.AppGenericName;
    }
    const fields = [appName, ...keywords, genericName].filter((field) => field !== null);
    const match = matchWords(words, title, fields);
    return match === null ? null : wordTier(match);
}

function compare<W extends WindowCandidate>(a: Ranked<W>, b: Ranked<W>): number {
    if (a.tier !== b.tier) {
        return a.tier - b.tier;
    }
    if (a.window.mru !== b.window.mru) {
        return a.window.mru - b.window.mru;
    }
    if (a.window.id === b.window.id) {
        return 0;
    }
    return a.window.id < b.window.id ? -1 : 1;
}

/**
 * Returns the windows whose title, app name, app keywords or app generic name match `query`, best first,
 * at most `limit` of them.
 */
export function matchWindows<W extends WindowCandidate>(
    query: string,
    windows: readonly W[],
    limit: number,
): W[] {
    const parsed = parseQuery(query);
    if (parsed.whole === '') {
        return [];
    }
    const ranked: Ranked<W>[] = [];
    for (const window of windows) {
        const tier = tierOf(parsed, fold(window.title), window);
        if (tier !== null) {
            ranked.push({ window, tier });
        }
    }
    ranked.sort(compare);
    return ranked.slice(0, Math.max(0, limit)).map((entry) => entry.window);
}
