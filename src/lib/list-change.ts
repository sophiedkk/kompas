/**
 * The list with `next` in place of `original`. A null `original` adds `next`, and a null `next`
 * removes `original`. When `original` is no longer listed, `next` is added.
 */
export function changeList<T>(
    items: readonly T[],
    original: T | null,
    next: T | null,
    same: (a: T, b: T) => boolean,
): T[] {
    const changed = [...items];
    const found = original === null ? -1 : changed.findIndex((item) => same(item, original));
    const added = next === null ? [] : [next];
    if (found === -1) return [...changed, ...added];
    changed.splice(found, 1, ...added);
    return changed;
}

/** The list with `item` back at `index`, or at the nearest end when the list got shorter. */
export function insertAt<T>(items: readonly T[], index: number, item: T): T[] {
    const changed = [...items];
    changed.splice(Math.max(0, index), 0, item);
    return changed;
}
