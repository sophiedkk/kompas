import type { Engine, ResultItem, SearchResults } from '../result.js';

/** A view of its own, which replaces the results (docs/architecture.md section 10.12). */
export interface OwnView {
    /** What the popup searches while it shows the view. */
    readonly engine: Engine;
    /** The entry's hint, which also names the entry to a screen reader. */
    readonly hint: string;
    /** The most characters the entry holds, when the view needs another limit. */
    readonly entryLength?: number;
    /** What the status line says over `query`, or null for the rules of a search. */
    status(query: string): string | null;
}

/**
 * The normal engine and that of a view behind one (docs/architecture.md section 10.12): the
 * popup searches through the one it shows. Only that one is open, so what you type in a view
 * reaches no source of the normal search.
 */
export class ViewSwitch implements Engine {
    readonly #results: Engine;
    // The view shown, or null for the results.
    #view: OwnView | null = null;
    #open = false;

    constructor(results: Engine) {
        this.#results = results;
    }

    get view(): OwnView | null {
        return this.#view;
    }

    /** Switches the view; while open, the old engine closes before the new one opens. */
    show(view: OwnView | null): void {
        if (view === this.#view) return;
        const old = this.#current;
        this.#view = view;
        if (!this.#open) return;
        old.close();
        this.#current.open();
    }

    open(): void {
        this.#open = true;
        this.#current.open();
    }

    search(query: string, update: (results: SearchResults) => void): SearchResults {
        return this.#current.search(query, update);
    }

    /** Hotkeys run results of the normal search, whatever the popup shows. */
    resolve(id: string): ResultItem | null {
        return this.#results.resolve(id);
    }

    /** The row of icons is the normal search's; a view lists no such row. */
    setRowLimit(limit: number): SearchResults | null {
        return this.#results.setRowLimit(limit);
    }

    forget(id: string): SearchResults | null {
        return this.#current.forget(id);
    }

    /** Closing returns to the normal view. */
    close(): void {
        const current = this.#current;
        this.#open = false;
        this.#view = null;
        current.close();
    }

    get #current(): Engine {
        return this.#view?.engine ?? this.#results;
    }
}
