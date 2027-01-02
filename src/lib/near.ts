import type { OwnAction } from './actions.js';
import {
    type AppCandidate,
    type AppUse,
    fold,
    isWordChar,
    type RankedApp,
    rankAppsBy,
    Tier,
} from './match.js';

// Below this many letters, one mistake leaves too little of the word to go by.
const MIN_LETTERS = 4;

/**
 * The characters of the folded and trimmed query, or null when it holds fewer than four
 * letters and so has no near matches (docs/architecture.md section 6.7).
 */
export function nearQuery(query: string): readonly string[] | null {
    const typed = fold(query).trim();
    const letters = typed.match(/\p{L}/gu)?.length ?? 0;
    return letters < MIN_LETTERS ? null : Array.from(typed);
}

// True when the query from `from` on stands in `text` at `at`.
function restAt(
    query: readonly string[],
    from: number,
    text: readonly string[],
    at: number,
): boolean {
    for (let index = from; index < query.length; index += 1) {
        if (text[at + index - from] !== query[index]) return false;
    }
    return true;
}

// Whether some beginning of `text` is at most one mistake from `query`: the first difference is
// the mistake, so only what follows it is compared again, without a distance table.
function startsNear(query: readonly string[], text: readonly string[]): boolean {
    let at = 0;
    while (at < query.length && query[at] === text[at]) at += 1;
    // The first letter must be right.
    if (at === 0) return false;
    if (at === query.length) return true;
    const swapped = query[at] === text[at + 1] && query[at + 1] === text[at];
    return (
        // A wrong letter, an extra one, a missing one, or two neighbours swapped.
        restAt(query, at + 1, text, at + 1) ||
        restAt(query, at + 1, text, at) ||
        restAt(query, at, text, at + 1) ||
        (swapped && restAt(query, at + 2, text, at + 2))
    );
}

/**
 * The tier of a near match of `query` (from `nearQuery`) with `name`: at the start of the
 * name, else at the start of a later word, else null.
 */
export function nearTier(query: readonly string[], name: string): Tier | null {
    const text = Array.from(fold(name));
    let inWord = false;
    for (const [start, char] of text.entries()) {
        const starts = !inWord && char === query[0];
        inWord = isWordChar(char);
        if (starts && inWord && startsNear(query, text.slice(start))) {
            return start === 0 ? Tier.NamePrefix : Tier.NameWordStart;
        }
    }
    return null;
}

/** The apps one mistake away from `query` by their names, in the order of apps of one tier. */
export function rankNearApps(
    query: string,
    apps: readonly AppCandidate[],
    use?: AppUse,
): RankedApp[] {
    const typed = nearQuery(query);
    return typed === null ? [] : rankAppsBy((name) => nearTier(typed, name), apps, use);
}

/**
 * Whether a command with this action of its own can be a near match. One that ends the session
 * or deletes something cannot, so a typo never selects it.
 */
export function allowsNearMatch(ownAction: OwnAction | undefined): boolean {
    switch (ownAction) {
        case 'run-power':
        case 'clear-clips':
            return false;
        case 'show-history':
        case undefined:
            return true;
    }
}
