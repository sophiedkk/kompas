/**
 * Moves a selection index by `step` within a list of `count` rows and stops
 * at the first and last row. Returns -1 when the list is empty.
 */
export function moveSelection(current: number, step: number, count: number): number {
    if (count <= 0) return -1;
    return Math.min(Math.max(current + step, 0), count - 1);
}
