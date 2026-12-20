import { moveSelection } from './selection.js';

/** What the list shows: the results, or the actions of one result (docs/architecture.md section 7.1). */
export type ListMode = 'results' | 'actions';

/** The keys the list handles; the popup maps key symbols to these. */
export type ListKey = 'up' | 'down' | 'enter' | 'tab' | 'escape';

/** What a key press does. `selected` is a row of the list the mode shows. */
export type KeyOutcome =
    | { readonly kind: 'move'; readonly selected: number }
    /** Results: run the chosen action of result `selected`. Actions: run action `selected`. */
    | { readonly kind: 'run'; readonly selected: number }
    | { readonly kind: 'show-actions'; readonly selected: number }
    /** Back to the results, with the result whose actions were shown still selected. */
    | { readonly kind: 'show-results' }
    | { readonly kind: 'close' }
    | { readonly kind: 'none' };

const NONE: KeyOutcome = { kind: 'none' };

/**
 * The outcome of `key` in `mode`, with row `selected` of `count` rows selected (-1 for none).
 * In the action list, Escape and Tab go back to the results instead of closing the popup.
 * No specification governs these keys: our own design.
 */
export function onListKey(
    mode: ListMode,
    key: ListKey,
    selected: number,
    count: number,
): KeyOutcome {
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
            if (mode === 'actions') return { kind: 'show-results' };
            return inRange ? { kind: 'show-actions', selected } : NONE;
        case 'escape':
            return mode === 'actions' ? { kind: 'show-results' } : { kind: 'close' };
    }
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
