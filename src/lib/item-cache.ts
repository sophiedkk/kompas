// NOTE: docs/architecture.md section 6.4: a result is the same object while what it shows stays
// the same, so the popup keeps its row.

/** One object per slot, made anew only when the slot's key changes. */
export class ItemCache<Slot, Item> {
    readonly #kept = new Map<Slot, { readonly key: string; readonly item: Item }>();

    /** The object of `slot` while `key` is the one it was made with, else what `make` returns. */
    get(slot: Slot, key: string, make: () => Item): Item {
        const known = this.#kept.get(slot);
        if (known?.key === key) return known.item;
        const item = make();
        this.#kept.set(slot, { key, item });
        return item;
    }

    /** Drops every slot that `slots` does not hold. */
    retain(slots: ReadonlySet<Slot>): void {
        for (const slot of this.#kept.keys()) if (!slots.has(slot)) this.#kept.delete(slot);
    }

    clear(): void {
        this.#kept.clear();
    }
}
