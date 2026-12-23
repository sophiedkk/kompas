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
 * when it is still listed, else the first row, or -1 when there is none to select.
 * `selectable` counts the leading rows Kompas may select itself; a row after them is
 * selected only by you (docs/architecture.md section 10.3).
 */
export function keepSelection(
    selectedId: string | null,
    ids: readonly string[],
    selectable = ids.length,
): number {
    const index = selectedId === null ? -1 : ids.indexOf(selectedId);
    if (index !== -1) return index;
    return selectable > 0 && ids.length > 0 ? 0 : -1;
}

/** `keepSelection` for a list whose first `matched` items are the results of the query. */
export function selectionIn(
    selectedId: string | null,
    found: { readonly items: readonly { readonly id: string }[]; readonly matched: number },
): number {
    return keepSelection(
        selectedId,
        found.items.map((item) => item.id),
        found.matched,
    );
}

/**
 * Whether you moved the selection for the current query, which decides what a list change
 * selects (docs/architecture.md section 8.1). No specification governs this: our own design.
 */
export class QueryChoice {
    #made = false;

    /** A new query starts over. */
    reset(): void {
        this.#made = false;
    }

    /** You chose a row: a selection key, a hover, or opening a result's actions. */
    make(): void {
        this.#made = true;
    }

    /**
     * The row to select and the scroll position after the list changed to `found`, where
     * `selectedId` was selected at `scroll`. Until you choose, the first result stays selected
     * and the list shows the top.
     */
    afterChange(
        selectedId: string | null,
        scroll: number,
        found: Parameters<typeof selectionIn>[1],
    ): { readonly selected: number; readonly scroll: number } {
        return {
            selected: selectionIn(this.#made ? selectedId : null, found),
            scroll: this.#made ? scroll : 0,
        };
    }
}

/** How many leading entries `next` shares with `previous`, compared by identity. */
export function unchangedPrefix<T>(previous: readonly T[], next: readonly T[]): number {
    let count = 0;
    while (count < previous.length && count < next.length && previous[count] === next[count]) {
        count += 1;
    }
    return count;
}

/** The search provider a result came from; apps and windows have none. */
export interface ResultGroup {
    /** The provider's desktop id, which tells two providers of the same name apart. */
    readonly id: string;
    /** The provider's app name, shown as the group's header. */
    readonly name: string;
}

/**
 * The header above each row: the group's name on the first row of a run of rows from the same
 * group, else null. A row without a group gets none (docs/architecture.md section 5.2).
 */
export function groupHeaders(groups: readonly (ResultGroup | null)[]): (string | null)[] {
    return groups.map((group, index) => {
        if (group === null) return null;
        return groups[index - 1]?.id === group.id ? null : group.name;
    });
}
