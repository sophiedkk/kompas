import { promote } from './history.js';
import type { Tier } from './match.js';

/** The most results a card of Kompas's own sources lists (docs/architecture.md section 5.10). */
export const CARD_ROWS = 5;

/** What the engine needs of a card: the id that tells it apart. */
export interface CardRef {
    readonly id: string;
}

/**
 * Where a source wants a result in the list (docs/architecture.md section 6.4), so the
 * engine never looks at what kind of result it is.
 */
export type Position<C extends CardRef = CardRef> =
    /**
     * In a card without a heading above the other parts, never promoted, and counted as a
     * result (section 5.10).
     */
    | { readonly kind: 'first' }
    /** Among apps and commands, by tier; a tie goes to the earlier source. */
    | { readonly kind: 'row'; readonly tier: Tier }
    /** In this card. The cards follow the order of their first result's source. */
    | { readonly kind: 'card'; readonly card: C }
    /**
     * In the card headed Web above the `last` results, never promoted, and counted as a result.
     * Kompas selects it when nothing stands above it, unless it waits (section 10.16).
     */
    | { readonly kind: 'offered'; readonly waits: boolean }
    /**
     * After everything, in the card headed Web, never promoted, and offered beside the results:
     * Kompas does not select it or count it as a result (section 10.3).
     */
    | { readonly kind: 'last' };

/** A result and the place its source gave it. */
export interface Placed<T, C extends CardRef = CardRef> {
    readonly item: T;
    readonly at: Position<C>;
}

/** The results of one card, in the order their source gave them. */
export interface CardResults<T, C extends CardRef> {
    readonly card: C;
    readonly items: readonly T[];
}

/** The results of every source, placed but not yet ranked by the pick history. */
export interface Arranged<T, C extends CardRef> {
    readonly first: readonly T[];
    /** By tier, apps before commands on a tie. */
    readonly row: readonly T[];
    readonly cards: readonly CardResults<T, C>[];
    /** The `offered` results Kompas may select, and below them those that wait for Down. */
    readonly offered: readonly T[];
    readonly waiting: readonly T[];
    readonly last: readonly T[];
}

/** One part of the list, from top to bottom (docs/architecture.md section 5.10). */
export interface Part<T, C extends CardRef = CardRef> {
    /** Tells the parts of one list apart, so a part that stays keeps its actor. */
    readonly key: string;
    readonly kind: Position['kind'];
    /** The card of a part of kind `card`, else null. */
    readonly card: C | null;
    readonly items: readonly T[];
}

interface Entry<T> {
    readonly item: T;
    readonly tier: number;
    readonly source: number;
}

function byTierThenSource<T>(a: Entry<T>, b: Entry<T>): number {
    return a.tier - b.tier || a.source - b.source;
}

/**
 * Sorts the answers of all sources into the parts of the list. `answers` holds one list per
 * source, in the order of the sources.
 */
export function arrange<T, C extends CardRef>(
    answers: readonly (readonly Placed<T, C>[])[],
): Arranged<T, C> {
    const first: T[] = [];
    const row: Entry<T>[] = [];
    const cards = new Map<string, { readonly card: C; readonly items: T[] }>();
    const offered: T[] = [];
    const waiting: T[] = [];
    const last: T[] = [];
    answers.forEach((answer, source) => {
        for (const { item, at } of answer) {
            switch (at.kind) {
                case 'first':
                    first.push(item);
                    break;
                case 'row':
                    row.push({ item, tier: at.tier, source });
                    break;
                case 'card': {
                    const known = cards.get(at.card.id);
                    if (known === undefined)
                        cards.set(at.card.id, { card: at.card, items: [item] });
                    else known.items.push(item);
                    break;
                }
                case 'offered':
                    (at.waits ? waiting : offered).push(item);
                    break;
                case 'last':
                    last.push(item);
                    break;
            }
        }
    });
    // Array.prototype.sort is stable (ECMAScript 2019), so a source's own order holds in a tier.
    row.sort(byTierThenSource);
    return {
        first,
        row: row.map(({ item }) => item),
        cards: [...cards.values()],
        offered,
        waiting,
        last,
    };
}

/** What `list` needs to rank and cut the arranged results. */
export interface ListOptions<T, C extends CardRef> {
    /** The most apps and commands, one row of icons (section 5.12). */
    readonly limit: number;
    /** The pick history's score of a result for the typed query. */
    readonly score: (item: T) => number;
    /** False for the empty state, which lists its picks as given (section 5.7). */
    readonly ranked: boolean;
    /** The result found by its alias, which `arranged` does not hold (section 10.10). */
    readonly aliased: Placed<T, C> | null;
}

function part<T, C extends CardRef>(
    kind: 'first' | 'row' | 'last',
    items: readonly T[],
): Part<T, C> {
    return { key: kind, kind, card: null, items };
}

/**
 * The parts of the list, empty ones left out: apps and commands promoted by the history and
 * then cut to `limit`, so a picked one can rise from beyond the cut; each card promoted inside
 * itself. The aliased result leads its part, and an aliased app or command goes above every
 * other result (docs/architecture.md sections 5.10 and 8.1).
 */
export function list<T extends { readonly id: string }, C extends CardRef>(
    arranged: Arranged<T, C>,
    options: ListOptions<T, C>,
): Part<T, C>[] {
    const { aliased, ranked, score } = options;
    const rank = (items: readonly T[]): readonly T[] =>
        ranked ? promote(items, () => '', score) : items;
    const inRow = aliased?.at.kind === 'row';
    const rows = rank(arranged.row);
    const lead = aliased === null ? [] : [aliased.item];
    const top = part<T, C>('first', inRow ? arranged.first : [...lead, ...arranged.first]);
    // An aliased app or command takes one of the row's places.
    const row = inRow ? [...lead, ...rows] : rows;
    const icons = part<T, C>('row', ranked ? row.slice(0, Math.max(0, options.limit)) : row);
    const cards = arranged.cards.map(
        ({ card, items }): Part<T, C> => ({
            key: `card:${card.id}`,
            kind: 'card',
            card,
            items: rank(items),
        }),
    );
    const parts = [
        ...(inRow ? [icons, top] : [top, icons]),
        ...cards,
        // One part, so the typed host and the web search share the card headed Web.
        part<T, C>('last', [...arranged.offered, ...arranged.waiting, ...arranged.last]),
    ];
    return parts.filter(({ items }) => items.length > 0);
}
