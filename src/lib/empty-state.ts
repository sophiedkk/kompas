/** The settings key, shared by the schema and the code (docs/architecture.md section 9.1). */
export const EMPTY_STATE_KEY = 'empty-state';

/** What the popup shows before you type (docs/architecture.md section 5.7). */
export type EmptyState = 'recent' | 'nothing' | 'favourites';

/** Every empty state, in the order the preferences list them. */
export const EMPTY_STATES: readonly EmptyState[] = ['recent', 'nothing', 'favourites'];

/** The most picks the `recent` empty state shows (docs/architecture.md section 8.4). */
export const RECENT_LIMIT = 5;

// NOTE: docs/architecture.md section 6.3: a provider result id starts with this.
const PROVIDER_PREFIX = 'provider:';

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

/**
 * The results of the most recent picks, newest first: provider results are left out, and
 * so is a pick that no longer resolves, such as a closed window (docs/architecture.md
 * section 8.4).
 */
export function recentItems<T>(
    recentIds: readonly string[],
    resolve: (id: string) => T | null,
): T[] {
    return resolveIds(
        recentIds.filter((id) => !id.startsWith(PROVIDER_PREFIX)),
        resolve,
        RECENT_LIMIT,
    );
}
