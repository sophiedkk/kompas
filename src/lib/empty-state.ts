import { isProviderResultId } from './result-id.js';

/** The settings key, shared by the schema and the code (docs/architecture.md section 9.1). */
export const EMPTY_STATE_KEY = 'empty-state';

/** What the popup shows before you type (docs/architecture.md section 5.7). */
export type EmptyState = 'recent' | 'nothing' | 'favourites';

/** Every empty state, in the order the preferences list them. */
export const EMPTY_STATES: readonly EmptyState[] = ['recent', 'nothing', 'favourites'];

/** The most picks the `recent` empty state shows (docs/architecture.md section 8.4). */
export const RECENT_LIMIT = 5;

function isEmptyState(value: string): value is EmptyState {
    return EMPTY_STATES.some((state) => state === value);
}

/**
 * Narrows the key's value. GSettings rejects a value outside the schema's enum, so an
 * unknown one only comes from a schema newer than this code, and it falls back to the
 * schema default.
 */
export function parseEmptyState(value: string): EmptyState {
    return isEmptyState(value) ? value : 'recent';
}

/** Resolves each id once, in order, drops ids that resolve to null and keeps the first `limit`. */
export function resolveIds<T>(
    ids: readonly string[],
    resolve: (id: string) => T | null,
    limit = Infinity,
): T[] {
    const items: T[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
        if (items.length >= limit) break;
        if (seen.has(id)) continue;
        seen.add(id);
        const item = resolve(id);
        if (item !== null) items.push(item);
    }
    return items;
}

function withoutProviderIds(ids: readonly string[]): string[] {
    return ids.filter((id) => !isProviderResultId(id));
}

/**
 * The results of the most recent picks, newest first: provider results are left out, and
 * so is a pick that no longer resolves, such as a closed window (docs/architecture.md
 * section 8.4).
 */
export function recentItems<T>(
    recentIds: readonly string[],
    resolve: (id: string) => T | null,
): T[] {
    return resolveIds(withoutProviderIds(recentIds), resolve, RECENT_LIMIT);
}

/** The ids the empty state lists, and the most of them that resolve to a result it shows. */
export interface EmptyList {
    readonly ids: readonly string[];
    readonly limit: number;
}

/**
 * The ids the empty state `state` lists. The engine resolves them through the sources and
 * keeps the first `limit` that resolve (docs/architecture.md sections 5.7 and 8.4). Each list
 * is read only for its own state.
 */
export function emptyList(
    state: EmptyState,
    recentIds: () => readonly string[],
    favouriteIds: () => readonly string[],
): EmptyList {
    switch (state) {
        case 'recent':
            return { ids: withoutProviderIds(recentIds()), limit: RECENT_LIMIT };
        case 'nothing':
            return { ids: [], limit: 0 };
        case 'favourites':
            return { ids: favouriteIds(), limit: Infinity };
    }
}
