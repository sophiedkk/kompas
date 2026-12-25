import type Clutter from 'gi://Clutter';

/**
 * Where `actor` lies in `list`, whose height the list scrolls. An allocation is relative to
 * the parent, so a row's is relative to its card (docs/architecture.md section 5.10).
 */
export function boxInList(actor: Clutter.Actor, list: Clutter.Actor): { y1: number; y2: number } {
    const { y1, y2 } = actor.get_allocation_box();
    let offset = 0;
    for (let parent = actor.get_parent(); parent !== null && parent !== list; ) {
        offset += parent.get_allocation_box().y1;
        parent = parent.get_parent();
    }
    return { y1: y1 + offset, y2: y2 + offset };
}
