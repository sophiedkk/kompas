import { promote } from './history.js';
import type { Tier } from './match.js';
import { placeWindows } from './windows.js';

/**
 * Where a source wants a result in the list (docs/architecture.md section 6.4), so the
 * engine never looks at what kind of result it is.
 */
export type Position =
    /**
     * Before the by-match results, outside the cut to `max-results`, never promoted, and
     * counted as a result (section 6.4).
     */
    | { readonly kind: 'first' }
    /** Among the other results that match, by tier; a tie goes to the earlier source. */
    | { readonly kind: 'match'; readonly tier: Tier }
    /** Right before the by-match result with this id, or after all of them when none has it. */
    | { readonly kind: 'beside'; readonly appId: string | null }
    /** In the group with this id, after the by-match results, in the order of the sources. */
    | { readonly kind: 'group'; readonly id: string }
    /**
     * After everything, outside the cut to `max-results`, never promoted, and offered beside
     * the results: Kompas does not select it or count it as a result (section 10.3).
     */
    | { readonly kind: 'last' };

/** A result and the place its source gave it. */
export interface Placed<T> {
    readonly item: T;
    readonly at: Position;
}

/** The results of every source, placed but not yet ranked by the pick history. */
export interface Arranged<T> {
    readonly first: T[];
    /** By-match results by tier, each window beside its app (section 8.1). */
    readonly local: T[];
    /** The group results, each group in the order its source gave it. */
    readonly groups: Grouped<T>[];
    readonly last: T[];
}

/** A group result with the id of its group. */
export interface Grouped<T> {
    readonly item: T;
    readonly group: string;
}

interface Entry<T> {
    readonly item: T;
    readonly tier: number;
    readonly source: number;
}

interface Keyed<T> {
    readonly id: string;
    readonly item: T;
}

interface Beside<T> {
    readonly appId: string | null;
    readonly item: T;
}

function byTierThenSource<T>(a: Entry<T>, b: Entry<T>): number {
    return a.tier - b.tier || a.source - b.source;
}

/**
 * Sorts the answers of all sources into the three parts of the list. `answers` holds one
 * list per source, in the order of the sources.
 */
export function arrange<T extends { readonly id: string }>(
    answers: readonly (readonly Placed<T>[])[],
): Arranged<T> {
    const first: T[] = [];
    const matched: Entry<T>[] = [];
    const beside: Beside<T>[] = [];
    const groups: Grouped<T>[] = [];
    const last: T[] = [];
    answers.forEach((answer, source) => {
        for (const { item, at } of answer) {
            switch (at.kind) {
                case 'first':
                    first.push(item);
                    break;
                case 'match':
                    matched.push({ item, tier: at.tier, source });
                    break;
                case 'beside':
                    beside.push({ item, appId: at.appId });
                    break;
                case 'group':
                    groups.push({ item, group: at.id });
                    break;
                case 'last':
                    last.push(item);
                    break;
            }
        }
    });
    // Array.prototype.sort is stable (ECMAScript 2019), so a source's own order holds in a tier.
    matched.sort(byTierThenSource);
    const apps: Keyed<T>[] = matched.map(({ item }) => ({ id: item.id, item }));
    const local = placeWindows(apps, beside, Infinity).map((entry) => entry.item);
    return { first, local, groups, last };
}

/** What `list` needs to rank and cut the arranged results. */
export interface ListOptions<T> {
    /** The most by-match and beside results (section 9.1). */
    readonly limit: number;
    /** The pick history's score of a result for the typed query. */
    readonly score: (item: T) => number;
    /** Listed as given, in place of the by-match results: the empty state (section 5.7). */
    readonly fixed?: readonly T[];
}

/**
 * The final list: the first results as they are; the by-match results promoted by the history
 * and then cut to `limit`, so a picked result can rise from beyond the cut; each group promoted
 * inside itself; the last results as they are (docs/architecture.md section 8.1).
 */
export function list<T extends { readonly id: string }>(
    arranged: Arranged<T>,
    options: ListOptions<T>,
): T[] {
    const local =
        options.fixed ??
        promote(arranged.local, () => '', options.score).slice(0, Math.max(0, options.limit));
    const groups = promote(
        arranged.groups.map(({ item, group }) => ({ id: item.id, group, item })),
        ({ group }) => group,
        ({ item }) => options.score(item),
    ).map(({ item }) => item);
    return [...arranged.first, ...local, ...groups, ...arranged.last];
}
