/**
 * Moves a selection index by `step` within a list of `count` rows and stops
 * at the first and last row. Returns -1 when the list is empty.
 */
export function moveSelection(current: number, step: number, count: number): number {
    if (count <= 0) return -1;
    return Math.min(Math.max(current + step, 0), count - 1);
}

/**
 * The row to select after the list changed for the same query: the row of `selectedId`
 * when it is still listed, else the first row, or -1 when the list is empty.
 */
export function keepSelection(selectedId: string | null, ids: readonly string[]): number {
    if (ids.length === 0) return -1;
    const index = selectedId === null ? -1 : ids.indexOf(selectedId);
    return index === -1 ? 0 : index;
}

/** How many leading entries `next` shares with `previous`, compared by identity. */
export function unchangedPrefix<T>(previous: readonly T[], next: readonly T[]): number {
    let count = 0;
    while (count < previous.length && count < next.length && previous[count] === next[count]) {
        count += 1;
    }
    return count;
}
