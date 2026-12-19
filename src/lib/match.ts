export interface AppCandidate {
    readonly id: string;
    readonly name: string;
    readonly keywords: readonly string[];
    /** The desktop file's `GenericName`, such as "Web Browser", or null when it has none. */
    readonly genericName: string | null;
    readonly executable: string | null;
}

// Lower is better. The order is documented in docs/architecture.md section 6.1.
const enum Tier {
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

/** Lowercases and strips accents, so "Café" and "cafe" compare equal. */
export function fold(text: string): string {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function isWordChar(char: string): boolean {
    return /[\p{L}\p{N}]/u.test(char);
}

/** True when `query` occurs in `text` at the start of a word. Both are folded already. */
export function startsAtWord(text: string, query: string): boolean {
    let from = text.indexOf(query);
    while (from !== -1) {
        if (from === 0 || !isWordChar(text.charAt(from - 1))) {
            return true;
        }
        from = text.indexOf(query, from + 1);
    }
    return false;
}

function basename(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
}

function tierOf(query: string, name: string, app: AppCandidate): Tier | null {
    if (name.startsWith(query)) {
        return Tier.NamePrefix;
    }
    if (startsAtWord(name, query)) {
        return Tier.NameWordStart;
    }
    if (name.includes(query)) {
        return Tier.NameSubstring;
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

/** Returns the apps that match `query`, best first, at most `limit` of them. */
export function matchApps(
    query: string,
    apps: readonly AppCandidate[],
    limit: number,
): AppCandidate[] {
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
    return ranked.slice(0, Math.max(0, limit)).map((entry) => entry.app);
}
