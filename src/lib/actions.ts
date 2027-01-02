/**
 * Set Alias and Set Hotkey, for a result whose id stays the same. The engine runs them itself
 * (docs/architecture.md section 10.10).
 */
export type EngineAction = 'set-alias' | 'set-hotkey';

/**
 * Forget Picks, which the engine adds to a result the pick history knows and the popup runs
 * itself (docs/architecture.md section 8.5), so no result's `activate` takes it.
 */
export type ForgetAction = 'forget-picks';

/** An action a result's `activate` takes. */
export type RunnableAction = Exclude<ActionId, ForgetAction>;

/** Show or Hide Preview, which the popup runs itself (docs/architecture.md section 7.4). */
export type PreviewAction = 'toggle-preview';

/** An action of the app's own desktop file, by its id there (docs/architecture.md section 7.5). */
export type OwnAppAction = `app-action:${string}`;

const OWN_PREFIX = 'app-action:';

/** The action that runs the desktop action `id`. */
export function ownAppAction(id: string): OwnAppAction {
    return `${OWN_PREFIX}${id}`;
}

export function isOwnAppAction(action: string): action is OwnAppAction {
    return action.startsWith(OWN_PREFIX);
}

/** The id the desktop file gives the action. */
export function desktopActionId(action: OwnAppAction): string {
    return action.slice(OWN_PREFIX.length);
}

/** The actions of an app result (docs/architecture.md section 7.1). */
export type AppAction =
    'open' | 'new-window' | 'quit' | OwnAppAction | EngineAction | PreviewAction;

/** The actions of a window result. */
export type WindowAction = 'switch' | 'close';

/** The actions of a provider result, Files results included. */
export type ProviderAction =
    | 'open'
    | 'show-in-files'
    | 'copy-path'
    | 'paste'
    | 'copy'
    /** Search in the provider's app, which ends the actions (docs/architecture.md section 5.11). */
    | 'launch-search'
    | PreviewAction;

/** The actions of a command that switches: explicit, never a toggle (docs/architecture.md section 10.1). */
export type SwitchAction = 'turn-on' | 'turn-off';

/**
 * The action of a power command (docs/architecture.md section 10.8), which its own name keeps
 * out of the history.
 */
export type PowerAction = 'run-power';

/**
 * The action of Clear Clipboard History (docs/architecture.md section 10.12), which its own name
 * keeps out of the history.
 */
export type ClearClipsAction = 'clear-clips';

/**
 * The action of Clipboard History (docs/architecture.md section 10.12), which the popup runs
 * itself and which is not recorded.
 */
export type HistoryAction = 'show-history';

/** The actions a command without a state can offer in place of `open`. */
export type OwnAction = PowerAction | ClearClipsAction | HistoryAction;

/** The actions of a clipboard history item (docs/architecture.md section 10.12). */
export type ClipAction =
    'paste-clip' | 'copy-clip' | 'save-snippet' | 'remove-clip' | PreviewAction;

/**
 * The actions of a command result; a command without a state only offers `open` or an action of
 * its own, and one that a hardware switch blocks only `show-block`, which says which switch.
 */
export type CommandAction =
    'open' | 'show-block' | OwnAction | SwitchAction | EngineAction | PreviewAction;

/** The one action of the web search row, which its own name keeps out of the history. */
export type WebAction = 'search-web';

/**
 * The actions of a quick link: `open` for a link, and for the search through one `search-link`,
 * which its own name keeps out of the history (docs/architecture.md section 10.7).
 */
export type LinkAction = 'open' | 'search-link' | EngineAction;

/** The actions of a snippet (docs/architecture.md section 10.9). */
export type SnippetAction = 'paste' | 'copy' | EngineAction | PreviewAction;

/**
 * The actions of a script (docs/architecture.md section 10.13): Run for an approved one, which
 * its own name keeps out of the history, and only Approve for any other. `ask-script-text` is
 * the Run of a script that asks for text, which the popup runs itself.
 */
export type ScriptAction = 'run-script' | 'ask-script-text' | 'approve-script' | EngineAction;

/**
 * The actions of the answer row, which their own names keep out of the history
 * (docs/architecture.md section 10.6).
 */
export type AnswerAction = 'paste-answer' | 'copy-answer' | 'open-calculator';

/**
 * The actions of a typed address or path (docs/architecture.md section 10.16), which their own
 * names keep out of the history.
 */
export type TypedAction = 'open-typed' | 'copy-typed' | 'show-typed';

/** An action any result offers, for code that handles every kind. */
export type ActionId =
    | AppAction
    | WindowAction
    | ProviderAction
    | CommandAction
    | WebAction
    | LinkAction
    | SnippetAction
    | ScriptAction
    | AnswerAction
    | ClipAction
    | TypedAction
    | ForgetAction;

/**
 * What a command is now: a switch that is `on` or `off`, `blocked` when a hardware switch
 * holds it, or `none` for a command that only acts and has no state to show. A command that is
 * not to be listed has no state at all.
 */
export type CommandState = 'on' | 'off' | 'blocked' | 'none';

interface AppFacts {
    readonly kind: 'app';
    readonly running: boolean;
    /** True for an app with a description, which its tile does not show (section 5.12). */
    readonly described: boolean;
    /** The ids of the app's own actions that the list shows (section 7.5). */
    readonly ownActions?: readonly string[];
}

interface WindowFacts {
    readonly kind: 'window';
    readonly closable: boolean;
}

interface ProviderFacts {
    readonly kind: 'provider';
    readonly desktopId: string;
    /** The scheme `GLib.Uri.peek_scheme` finds in the provider's own result id. */
    readonly scheme: string | null;
    /** True when `Gio.File.new_for_uri(id).get_path()` gives a path. */
    readonly hasPath: boolean;
    /** The text the provider gives for the clipboard; null when there is none. */
    readonly clipboardText: string | null;
}

interface CommandFacts {
    readonly kind: 'command';
    readonly state: CommandState;
    /** The action of a command without a state, when it is not `open`. */
    readonly ownAction?: OwnAction | undefined;
}

interface AnswerFacts {
    readonly kind: 'answer';
    /** True when Calculator offered to open the calculation. */
    readonly canOpen: boolean;
}

interface SnippetFacts {
    readonly kind: 'snippet';
}

interface ScriptFacts {
    readonly kind: 'script';
    readonly approved: boolean;
    /** True for a script that asks for text before it runs. */
    readonly asks: boolean;
}

interface ClipFacts {
    readonly kind: 'clip';
    /** True for a text that a snippet can hold. */
    readonly savable: boolean;
}

interface TypedFacts {
    readonly kind: 'typed';
    readonly target: 'address' | 'path';
    /** True for a path that Enter shows in Files and does not open (section 10.16). */
    readonly showsFirst: boolean;
}

/** What decides the actions of a result; the adapters read each fact from the shell. */
export type ResultFacts =
    | AppFacts
    | WindowFacts
    | ProviderFacts
    | CommandFacts
    | SnippetFacts
    | ScriptFacts
    | AnswerFacts
    | ClipFacts
    | TypedFacts;

// NOTE: docs/architecture.md section 7.1: Nautilus 51.2 uses the hit's URI as the result id
// (src/nautilus-shell-search-provider.c), and Files results are this provider's.
export const FILES_DESKTOP_ID = 'org.gnome.Nautilus.desktop';

// NOTE: docs/architecture.md section 7.3: a line break or control character in a provider's text
// can run a command in a terminal, and the row does not show the text. Our own design.
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;

// NOTE: docs/architecture.md section 7.4: Show Preview is offered where the pane shows more
// than the row or tile does. Our own design.
function appActions(facts: AppFacts): readonly AppAction[] {
    const actions: AppAction[] = ['open', 'new-window'];
    actions.push(...(facts.ownActions ?? []).map(ownAppAction));
    if (facts.running) actions.push('quit');
    actions.push('set-alias', 'set-hotkey');
    // A running app has windows to list.
    if (facts.running || facts.described) actions.push('toggle-preview');
    return actions;
}

function windowActions(facts: WindowFacts): readonly WindowAction[] {
    return facts.closable ? ['switch', 'close'] : ['switch'];
}

function filesActions(facts: ProviderFacts): readonly ProviderAction[] {
    const actions: ProviderAction[] = ['open', 'show-in-files'];
    if (facts.hasPath) actions.push('copy-path');
    if (facts.scheme === 'file') actions.push('toggle-preview');
    return actions;
}

function providerActions(facts: ProviderFacts): readonly ProviderAction[] {
    return [...ownProviderActions(facts), 'launch-search'];
}

function ownProviderActions(facts: ProviderFacts): readonly ProviderAction[] {
    if (facts.desktopId === FILES_DESKTOP_ID && facts.scheme !== null) return filesActions(facts);
    if (facts.clipboardText === null) return ['open'];
    return CONTROL.test(facts.clipboardText) ? ['copy'] : ['paste', 'copy'];
}

function ownActions(facts: CommandFacts): readonly CommandAction[] {
    switch (facts.state) {
        case 'on':
            return ['turn-off'];
        case 'off':
            return ['turn-on'];
        case 'blocked':
            return ['show-block'];
        case 'none':
            return [facts.ownAction ?? 'open'];
    }
}

function commandActions(facts: CommandFacts): readonly CommandAction[] {
    // Every command has a description, which its tile does not show.
    return [...ownActions(facts), 'set-alias', 'set-hotkey', 'toggle-preview'];
}

function answerActions(facts: AnswerFacts): readonly AnswerAction[] {
    return facts.canOpen
        ? ['paste-answer', 'copy-answer', 'open-calculator']
        : ['paste-answer', 'copy-answer'];
}

function scriptActions(facts: ScriptFacts): readonly ScriptAction[] {
    if (!facts.approved) return ['approve-script'];
    return [facts.asks ? 'ask-script-text' : 'run-script', 'set-alias', 'set-hotkey'];
}

function clipActions(facts: ClipFacts): readonly ClipAction[] {
    const actions: ClipAction[] = ['paste-clip', 'copy-clip'];
    if (facts.savable) actions.push('save-snippet');
    // The pane shows a whole text and a larger picture.
    actions.push('remove-clip', 'toggle-preview');
    return actions;
}

function typedActions({ target, showsFirst }: TypedFacts): readonly TypedAction[] {
    if (target === 'address') return ['open-typed', 'copy-typed'];
    return showsFirst
        ? ['show-typed', 'open-typed', 'copy-typed']
        : ['open-typed', 'show-typed', 'copy-typed'];
}

/**
 * The actions of a result, the default first. An app offers Quit only while it runs, as the
 * dash's menu shows it, and a window offers Close only when it can be closed. A command that
 * switches offers the one action that leads away from its state, so a state that changes while
 * the list is open cannot turn the choice around; one without a state offers `open` or its own
 * action, and a blocked one `show-block` (docs/architecture.md section 10.1).
 */
export function actionsFor(facts: AppFacts): readonly AppAction[];
export function actionsFor(facts: WindowFacts): readonly WindowAction[];
export function actionsFor(facts: ProviderFacts): readonly ProviderAction[];
export function actionsFor(facts: CommandFacts): readonly CommandAction[];
export function actionsFor(facts: SnippetFacts): readonly SnippetAction[];
export function actionsFor(facts: ScriptFacts): readonly ScriptAction[];
export function actionsFor(facts: AnswerFacts): readonly AnswerAction[];
export function actionsFor(facts: ClipFacts): readonly ClipAction[];
export function actionsFor(facts: TypedFacts): readonly TypedAction[];
export function actionsFor(facts: ResultFacts): readonly ActionId[] {
    switch (facts.kind) {
        case 'app':
            return appActions(facts);
        case 'window':
            return windowActions(facts);
        case 'provider':
            return providerActions(facts);
        case 'command':
            return commandActions(facts);
        case 'snippet':
            return ['paste', 'copy', 'set-alias', 'set-hotkey', 'toggle-preview'];
        case 'script':
            return scriptActions(facts);
        case 'answer':
            return answerActions(facts);
        case 'clip':
            return clipActions(facts);
        case 'typed':
            return typedActions(facts);
    }
}

/** True for an action that opens a view of its own, so the popup stays open (section 10.12). */
export function opensView(action: ActionId): boolean {
    return action === 'show-history' || action === 'ask-script-text';
}

/**
 * The action Enter, a click or a hotkey runs. With Ctrl held it is New Window where the result
 * offers one, and the default otherwise (docs/architecture.md section 7.1). Forget Picks is
 * never a default (section 8.5).
 */
export function chosenAction(actions: readonly ActionId[], ctrl: boolean): RunnableAction | null {
    if (ctrl && actions.includes('new-window')) return 'new-window';
    const first = actions[0];
    return first === undefined || first === 'forget-picks' ? null : first;
}

/**
 * The row of the action list that Enter runs: the selected one, and with Ctrl held New Window
 * where the result offers it (docs/architecture.md section 7.1).
 */
export function chosenRow(actions: readonly ActionId[], selected: number, ctrl: boolean): number {
    const newWindow = ctrl ? actions.indexOf('new-window') : -1;
    return newWindow === -1 ? selected : newWindow;
}

/** True when a result offers more than the action Enter runs, so its row shows the actions button. */
export function hasOtherActions(actions: readonly ActionId[]): boolean {
    return actions.length > 1;
}

/**
 * True when running `action` counts as a pick for the history (docs/architecture.md section
 * 8.2). Quit and Close end the thing you picked, and a blocked command does nothing, so none
 * of them raises it, and nor do Set Alias and Set Hotkey, which run nothing. A web search, a
 * search through a quick link and an answer are never recorded, and nor are a power command and
 * Clear Clipboard History, which the recent list would then run on Enter (sections 10.8 and
 * 10.12). Nothing of the clipboard view is recorded, and nor is opening it (section 10.12).
 * A script run is not recorded, because its query could be the script's text (section 10.13).
 * Search in opens an app on the terms and picks no result (section 5.11). A typed address or path
 * is never recorded (section 10.16).
 */
// eslint-disable-next-line complexity -- one case per action, so a new action must choose
export function recordsPick(action: ActionId): boolean {
    // An app's own action is a pick of the app (section 7.5).
    if (isOwnAppAction(action)) return true;
    switch (action) {
        case 'quit':
        case 'close':
        case 'search-web':
        case 'search-link':
        case 'show-block':
        case 'paste-answer':
        case 'copy-answer':
        case 'open-calculator':
        case 'run-power':
        case 'clear-clips':
        case 'show-history':
        case 'run-script':
        case 'ask-script-text':
        case 'approve-script':
        case 'paste-clip':
        case 'copy-clip':
        case 'save-snippet':
        case 'remove-clip':
        case 'toggle-preview':
        case 'launch-search':
        case 'set-alias':
        case 'set-hotkey':
        case 'open-typed':
        case 'copy-typed':
        case 'show-typed':
        case 'forget-picks':
            return false;
        case 'open':
        case 'new-window':
        case 'switch':
        case 'show-in-files':
        case 'copy-path':
        case 'paste':
        case 'copy':
        case 'turn-on':
        case 'turn-off':
            return true;
    }
}
