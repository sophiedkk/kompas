import type Gio from 'gi://Gio';

import type { Alias } from './lib/aliases.js';
import type {
    ActionId,
    AnswerAction,
    AppAction,
    ClipAction,
    CommandAction,
    ForgetAction,
    LinkAction,
    ProviderAction,
    ScriptAction,
    SnippetAction,
    TypedAction,
    WebAction,
    WindowAction,
} from './lib/actions.js';
import type GLib from 'gi://GLib';
import type { TextRange } from './lib/match.js';
import type { Part, Placed, Position } from './lib/merge.js';
import type { MoreResults } from './lib/providers.js';
import { type ProviderProgress, SETTLED } from './lib/search-status.js';
import type { ClipboardContent, WriteOptions } from './clipboard.js';

/** What an action may ask of the popup while it runs. */
export interface ActionContext {
    /** Pastes `content` into the window that had the focus before the popup opened (section 7.2). */
    pasteBack(content: ClipboardContent, options?: WriteOptions): void;
}

/** What a result stands for, which the rows and the preview pane read. */
export type ResultKind =
    | 'app'
    | 'window'
    | 'provider'
    | 'command'
    | 'web'
    | 'link'
    | 'snippet'
    | 'script'
    | 'answer'
    | 'clip'
    | 'typed';

/** The actions each kind of result offers; a result of kind `K` takes only these. */
interface ActionsByKind {
    readonly app: AppAction;
    readonly window: WindowAction;
    readonly provider: ProviderAction;
    readonly command: CommandAction;
    readonly web: WebAction;
    readonly link: LinkAction;
    readonly snippet: SnippetAction;
    readonly script: ScriptAction;
    readonly answer: AnswerAction;
    readonly clip: ClipAction;
    readonly typed: TypedAction;
}

/**
 * A result. `ResultItem<'app'>` offers and runs only app actions; plain `ResultItem` is any
 * kind, which is what the popup and the combined source handle.
 */
export interface ResultItem<K extends ResultKind = ResultKind> {
    readonly id: string;
    readonly kind: K;
    readonly name: string;
    /** The parts of `name` the query matched, shown in bold (docs/architecture.md section 5.2). */
    readonly highlights: readonly TextRange[];
    /** The second line of the row, or null for a one-line row. */
    readonly description: string | null;
    /** A second line shortened in its middle, so its end stays (section 6.5). */
    readonly shortensInMiddle?: boolean;
    /** The lines the preview pane shows in place of the second line (section 5.9). */
    readonly previewText?: string;
    /** A copied image, whose thumbnail stands for the icon (section 10.12). */
    readonly picture?: Picture;
    /** The state shown at the end of the row, or null for a row without one (section 10.1). */
    readonly badge: RowBadge | null;
    readonly gicon: Gio.Icon | null;
    /** The actions the result offers, the default first (docs/architecture.md section 7.1). */
    readonly actions: readonly (ActionsByKind[K] | ForgetAction)[];
    /** The label of `show-block`, for a command that a hardware switch can block (section 10.1). */
    readonly blockLabel?: string;
    /** The names of an app's own actions, which their rows show (section 7.5). */
    readonly actionNames?: ReadonlyMap<ActionId, string>;
    /** The app `launch-search` opens, which its label names (section 5.11). */
    readonly appName?: string;
    /** The label of `open-calculator`, as Calculator words it (section 10.6). */
    readonly calculatorLabel?: string;
    activate(action: ActionsByKind[K], context: ActionContext): void;
}

/** A PNG held in memory and the size its header gives. */
export interface Picture {
    readonly bytes: GLib.Bytes;
    readonly width: number;
    readonly height: number;
}

/** A badge at the end of a row: its text, and whether it shows an active state (section 10.1). */
export interface RowBadge {
    readonly text: string;
    readonly active: boolean;
}

/** What a card's heading shows (docs/architecture.md section 5.10). */
export interface CardHeading {
    readonly name: string;
    readonly gicon: Gio.Icon | null;
    /** True when an app stands behind the card, so a click on the heading opens it (section 5.11). */
    readonly opensApp?: boolean;
}

/** What a card's heading opens (section 5.11). */
export interface CardSearch {
    /** The terms the card's results answer. */
    readonly terms: readonly string[];
    /** Opens the card's app with the search `terms`. */
    launch(terms: readonly string[]): void;
}

/** A card of the list: a provider's, Kompas's own, or the clipboard view's. */
export interface ResultCard {
    /** Tells the cards apart; a provider's is its desktop id. */
    readonly id: string;
    /** Null for a card without a heading. */
    readonly heading: CardHeading | null;
}

export type PlacedResult = Placed<ResultItem, ResultCard>;
export type ResultPosition = Position<ResultCard>;
export type ResultPart = Part<ResultItem, ResultCard>;

/** The results listed for a query, and how far the search providers are with it. */
export interface SearchResults {
    /** Every listed result, in the order the list shows them. */
    readonly items: readonly ResultItem[];
    /** The same results by the part they stand in (docs/architecture.md section 5.10). */
    readonly parts: readonly ResultPart[];
    /** How many leading items are results of the query; the rest are only offered (section 10.3). */
    readonly matched: number;
    /** How many leading items Kompas may select itself (sections 10.3 and 10.16). */
    readonly selectable: number;
    readonly progress: ProviderProgress;
    /** By card id, for the cards whose heading opens an app (section 5.11). */
    readonly searches: ReadonlyMap<string, CardSearch>;
    /** By card id, what there is beyond the results the card lists (section 5.11). */
    readonly more: ReadonlyMap<string, MoreResults>;
}

/** The results before any search. */
export const NOTHING_FOUND: SearchResults = {
    items: [],
    parts: [],
    matched: 0,
    selectable: 0,
    progress: SETTLED,
    searches: new Map(),
    more: new Map(),
};

/** What a source knows now for its last query, and how far it is (section 6.4). */
export interface Answer {
    readonly results: readonly PlacedResult[];
    /** Only a source that waits for others, such as the search providers, reports more than settled. */
    readonly progress: ProviderProgress;
    /** By card id, from a source whose cards open an app (section 5.11). */
    readonly searches?: ReadonlyMap<string, CardSearch>;
    /** By card id, from a source that lists fewer results than it found (section 5.11). */
    readonly more?: ReadonlyMap<string, MoreResults>;
}

/** The answer of a source with nothing to show, and nothing still to come. */
export const NO_ANSWER: Answer = { results: [], progress: SETTLED };

/**
 * A source of results: apps, windows, search providers, commands (docs/architecture.md
 * section 6.4). The engine calls each member through `contained`, so one that throws adds
 * nothing and stops no other source.
 */
export interface Source {
    /** A fixed label for the log when a call throws. */
    readonly name: string;
    /**
     * The popup opened. Connect the signals you follow while it is open, on a tracker of
     * your own, and keep `changed`: call it when `answer()` has something new.
     */
    open(changed: () => void): void;
    /** Starts a search for `query` and drops the one before it. */
    search(query: string): void;
    /** What the source knows now for the last query. It starts no work. */
    answer(): Answer;
    /**
     * The result with this id and its place in the list, or null, also while the popup is
     * closed; the empty state and aliases resolve their ids with it (sections 5.7 and 10.10).
     */
    resolve(id: string): PlacedResult | null;
    /**
     * The results one typing mistake away from the last query. The engine asks only when a
     * settled search lists no result; only apps and commands have them (section 6.7).
     */
    near?(): readonly PlacedResult[];
    /** The popup closed: disconnect the signals of `open` and drop pending work. */
    close(): void;
}

/** What the engine needs for aliases and hotkeys (section 10.10). */
export interface AliasHost {
    /** The aliases that hold the rules; the engine reads them on each opening. */
    read(): readonly Alias[];
    /** Set Alias: asks the preferences for the alias of the result `item`. */
    setAlias(item: { readonly id: string; readonly name: string }): void;
    /** Set Hotkey: asks the preferences for the hotkey of the result `item`. */
    setHotkey(item: { readonly id: string; readonly name: string }): void;
}

/** What the popup talks to: the query engine. */
export interface Engine {
    /** The popup opened. Call it before the first `search` of an opening. */
    open(): void;
    /**
     * Returns the results known now for `query`. Results that change later reach `update`
     * as the full new list, until the next search or `close()`.
     */
    search(query: string, update: (results: SearchResults) => void): SearchResults;
    /** The result with this id, or null, also while the popup is closed (section 10.10). */
    resolve(id: string): ResultItem | null;
    /**
     * Cuts the apps and commands of a query to `limit` (section 5.12). Returns the new list
     * when the limit changed and a query is listed, else null. It searches nothing.
     */
    setRowLimit(limit: number): SearchResults | null;
    /**
     * Forgets the picks of the result `id` and returns the list anew, or null when no query is
     * listed. It searches nothing (section 8.5).
     */
    forget(id: string): SearchResults | null;
    /** The popup closed: drop pending work. */
    close(): void;
}
