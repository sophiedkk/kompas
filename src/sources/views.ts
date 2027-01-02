import type { Engine, ResultItem, SearchResults } from '../result.js';

/** What the popup searches: everything, or the clipboard history. */
export type View = 'results' | 'clipboard';

/**
 * Two engines behind one (docs/architecture.md section 10.12): the popup searches through
 * the one of the view it shows. Only that one is open, so what you type in the clipboard view
 * reaches no source of the other.
 */
export class ViewSwitch implements Engine {
    readonly #results: Engine;
    readonly #clipboard: Engine;
    readonly #historyEmpty: () => boolean;
    #view: View = 'results';
    #open = false;

    constructor(results: Engine, clipboard: Engine, historyEmpty: () => boolean) {
        this.#results = results;
        this.#clipboard = clipboard;
        this.#historyEmpty = historyEmpty;
    }

    get view(): View {
        return this.#view;
    }

    /** True when the clipboard history holds nothing. */
    get historyEmpty(): boolean {
        return this.#historyEmpty();
    }

    /** Switches the view; while open, the old engine closes before the new one opens. */
    show(view: View): void {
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

    /** Both engines take the limit, so a view switched to later has it. */
    setRowLimit(limit: number): SearchResults | null {
        const shown = this.#current.setRowLimit(limit);
        const other = this.#view === 'clipboard' ? this.#results : this.#clipboard;
        other.setRowLimit(limit);
        return shown;
    }

    forget(id: string): SearchResults | null {
        return this.#current.forget(id);
    }

    /** Closing returns to the normal view. */
    close(): void {
        const current = this.#current;
        this.#open = false;
        this.#view = 'results';
        current.close();
    }

    get #current(): Engine {
        return this.#view === 'clipboard' ? this.#clipboard : this.#results;
    }
}
