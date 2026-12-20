import { findQuery, fold, type Place } from './match.js';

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

function tierOf(query: string, title: string, window: WindowCandidate): Tier | null {
    const found = findQuery(title, query);
    if (found !== null) {
        return titleTier(found.place);
    }
    if (window.appName !== null && fold(window.appName).includes(query)) {
        return Tier.AppName;
    }
    if (window.appKeywords.some((keyword) => fold(keyword).includes(query))) {
        return Tier.AppKeyword;
    }
    if (window.appGenericName !== null && fold(window.appGenericName).includes(query)) {
        return Tier.AppGenericName;
    }
    return null;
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
    const folded = fold(query).trim();
    if (folded === '') {
        return [];
    }
    const ranked: Ranked<W>[] = [];
    for (const window of windows) {
        const tier = tierOf(folded, fold(window.title), window);
        if (tier !== null) {
            ranked.push({ window, tier });
        }
    }
    ranked.sort(compare);
    return ranked.slice(0, Math.max(0, limit)).map((entry) => entry.window);
}

/**
 * Puts each window right before the app result that owns it, and the windows of
 * unlisted apps after all apps, then keeps the first `limit` (docs/architecture.md
 * section 8.1). Both lists keep their own order.
 */
export function placeWindows<
    A extends { readonly id: string },
    W extends { readonly appId: string | null },
>(apps: readonly A[], windows: readonly W[], limit: number): (A | W)[] {
    const placed: (A | W)[] = [];
    const used = new Set<W>();
    for (const app of apps) {
        for (const window of windows) {
            if (window.appId === app.id && !used.has(window)) {
                placed.push(window);
                used.add(window);
            }
        }
        placed.push(app);
    }
    for (const window of windows) {
        if (!used.has(window)) {
            placed.push(window);
        }
    }
    return placed.slice(0, Math.max(0, limit));
}
