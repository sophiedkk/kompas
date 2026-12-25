/** A child to put at `index`, after the placements before it. */
export interface Placement<T> {
    readonly child: T;
    readonly index: number;
    /** False for a child the container holds already, which moves. */
    readonly added: boolean;
}

/** How a container's children become the wanted ones. */
export interface ChildPlan<T> {
    /** The children that leave the container; do this first. */
    readonly removed: readonly T[];
    readonly placed: readonly Placement<T>[];
}

/**
 * The changes that turn `current` into `wanted`, compared by identity. A child that keeps its
 * place among the others is not touched, so a press on it survives the change
 * (docs/architecture.md section 6.4).
 */
export function planChildren<T>(current: readonly T[], wanted: readonly T[]): ChildPlan<T> {
    const stays = new Set(wanted);
    const now = current.filter((child) => stays.has(child));
    const held = new Set(now);
    const placed: Placement<T>[] = [];
    wanted.forEach((child, index) => {
        if (now[index] === child) return;
        const from = now.indexOf(child);
        if (from !== -1) now.splice(from, 1);
        now.splice(index, 0, child);
        placed.push({ child, index, added: !held.has(child) });
    });
    return { removed: current.filter((child) => !stays.has(child)), placed };
}
