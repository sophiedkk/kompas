import type { ActionId } from './actions.js';
import { moveSelection } from './selection.js';

/** What the list shows: the results, or the actions of one result (docs/architecture.md section 7.1). */
export type ListMode = 'results' | 'actions';

/**
 * The keys the list handles; the popup maps key symbols to these.
 * `menu` is the context-menu key: Menu or Shift+F10. `preview` is F9, and `page-up` and
 * `page-down` are Page Up and Page Down, each without a modifier. `preferences` is Ctrl+, and
 * `shortcuts` is Ctrl+?.
 */
export type ListKey = 'up' | 'down' | 'enter' | 'tab' | 'menu' | 'escape' | PlainKey;

/** The keys whose outcome is the same in either mode and with any selection. */
type PlainKey = 'preview' | 'page-up' | 'page-down' | 'preferences' | 'shortcuts';

/** What a key press does. `selected` is a row of the list the mode shows. */
export type KeyOutcome =
    | { readonly kind: 'move'; readonly selected: number }
    /** Results: run the chosen action of result `selected`. Actions: run action `selected`. */
    | { readonly kind: 'run'; readonly selected: number }
    | { readonly kind: 'show-actions'; readonly selected: number }
    /** Back to the results, with the result whose actions were shown still selected. */
    | { readonly kind: 'show-results' }
    | { readonly kind: 'close' }
    /** Open or close the preview pane (docs/architecture.md section 5.9). */
    | { readonly kind: 'toggle-preview' }
    /** Move by what the list shows at once, up (-1) or down (1). */
    | { readonly kind: 'page'; readonly step: -1 | 1 }
    /** Open the preferences, and on the list of keys when `keys` is true. */
    | { readonly kind: 'preferences'; readonly keys: boolean }
    | { readonly kind: 'none' };

const NONE: KeyOutcome = { kind: 'none' };

const PLAIN: Readonly<Record<PlainKey, KeyOutcome>> = {
    preview: { kind: 'toggle-preview' },
    'page-up': { kind: 'page', step: -1 },
    'page-down': { kind: 'page', step: 1 },
    preferences: { kind: 'preferences', keys: false },
    shortcuts: { kind: 'preferences', keys: true },
};

function isPlain(key: ListKey): key is PlainKey {
    return Object.hasOwn(PLAIN, key);
}

function toggleActions(mode: ListMode, selected: number, inRange: boolean): KeyOutcome {
    if (mode === 'actions') return { kind: 'show-results' };
    return inRange ? { kind: 'show-actions', selected } : NONE;
}

/**
 * The outcome of `key` in `mode`, with row `selected` of `count` rows selected (-1 for none).
 * In the action list, Escape, Tab and Menu go back to the results instead of closing the popup.
 * Menu opens the action list as the HIG's context-menu key (docs/architecture.md section 5.6);
 * no specification governs the other keys: our own design.
 */
export function onListKey(
    mode: ListMode,
    key: ListKey,
    selected: number,
    count: number,
): KeyOutcome {
    if (isPlain(key)) return PLAIN[key];
    const inRange = selected >= 0 && selected < count;
    switch (key) {
        case 'up':
        case 'down':
            return {
                kind: 'move',
                selected: moveSelection(selected, key === 'up' ? -1 : 1, count),
            };
        case 'enter':
            return inRange ? { kind: 'run', selected } : NONE;
        case 'tab':
        case 'menu':
            return toggleActions(mode, selected, inRange);
        case 'escape':
            return mode === 'actions' ? { kind: 'show-results' } : { kind: 'close' };
    }
}

/** A key that runs an action on the selected result: F9, or Ctrl+Enter. */
export type ActionKey = 'f9' | 'ctrl-enter';

// NOTE: docs/architecture.md section 7.4: the keys of `listKey` and `chosenAction` that run one
// action by name. Enter runs whichever action is selected, so no row shows it. Our own design.
const ACTION_KEYS: Partial<Record<ActionId, ActionKey>> = {
    'toggle-preview': 'f9',
    'new-window': 'ctrl-enter',
};

/** The key the action list shows beside `action`, or null for an action without one. */
export function actionKey(action: ActionId): ActionKey | null {
    return ACTION_KEYS[action] ?? null;
}

/**
 * Why a secondary click on result `index` (-1 when that result is no longer listed) does
 * not show its actions once the deferred swap runs in `mode`, or null when it does.
 * No specification governs this: our own design.
 */
export function droppedSecondaryClick(mode: ListMode, index: number): string | null {
    if (mode === 'actions') return 'the action list is already shown';
    if (index === -1) return 'the result is no longer listed';
    return null;
}
