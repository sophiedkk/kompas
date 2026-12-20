import type Gio from 'gi://Gio';

import type { ActionId } from './lib/actions.js';
import type { TextRange } from './lib/match.js';
import type { ProviderProgress } from './lib/search-status.js';
import type { ResultGroup } from './lib/selection.js';

/** What an action may ask of the popup while it runs. */
export interface ActionContext {
    /** Pastes `text` into the window that had the focus before the popup opened (section 7.2). */
    pasteBack(text: string): void;
}

/** What a result stands for; only a window row carries a kind icon (section 5.2). */
export type ResultKind = 'app' | 'window' | 'provider';

export interface ResultItem {
    readonly id: string;
    readonly kind: ResultKind;
    readonly name: string;
    /** The parts of `name` the query matched, shown in bold (docs/architecture.md section 5.2). */
    readonly highlights: readonly TextRange[];
    /** The second line of the row, or null for a one-line row. */
    readonly description: string | null;
    readonly gicon: Gio.Icon | null;
    /** The provider group the result belongs to, or null for an app or a window. */
    readonly group: ProviderGroup | null;
    /** The actions the result offers, the default first (docs/architecture.md section 7.1). */
    readonly actions: readonly ActionId[];
    activate(action: ActionId, context: ActionContext): void;
}

/** A provider group as the popup shows it: its app's icon beside its name. */
export interface ProviderGroup extends ResultGroup {
    readonly gicon: Gio.Icon | null;
}

/** The results listed for a query, and how far the search providers are with it. */
export interface SearchResults {
    readonly items: readonly ResultItem[];
    readonly progress: ProviderProgress;
}

export interface ResultSource {
    /**
     * Returns the results known now for `query`. Results and provider progress that change
     * later reach `update` as the full new list, until the next search or `stop()`.
     */
    search(query: string, update: (results: SearchResults) => void): SearchResults;
    /** The popup closed: drop pending work. */
    stop(): void;
}
