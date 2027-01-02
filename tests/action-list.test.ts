import { describe, expect, it } from 'vitest';

import { droppedSecondaryClick, onListKey, actionKey } from '../src/lib/action-list.js';

describe('onListKey in the results', () => {
    it('moves the selection down', () => {
        expect(onListKey('results', 'down', 0, 3)).toEqual({ kind: 'move', selected: 1 });
    });

    it('moves the selection up', () => {
        expect(onListKey('results', 'up', 2, 3)).toEqual({ kind: 'move', selected: 1 });
    });

    it('runs the selected result on Enter', () => {
        expect(onListKey('results', 'enter', 1, 3)).toEqual({ kind: 'run', selected: 1 });
    });

    it('does nothing on Enter without a selection', () => {
        expect(onListKey('results', 'enter', -1, 0)).toEqual({ kind: 'none' });
    });

    it('shows the actions of the selected result on Tab', () => {
        expect(onListKey('results', 'tab', 2, 3)).toEqual({ kind: 'show-actions', selected: 2 });
    });

    it('does nothing on Tab without a selection', () => {
        expect(onListKey('results', 'tab', -1, 0)).toEqual({ kind: 'none' });
    });

    it('shows the actions of the selected result on Menu or Shift+F10', () => {
        expect(onListKey('results', 'menu', 1, 3)).toEqual({ kind: 'show-actions', selected: 1 });
    });

    it('does nothing on Menu or Shift+F10 without a selection', () => {
        expect(onListKey('results', 'menu', -1, 0)).toEqual({ kind: 'none' });
    });

    it('closes the popup on Escape', () => {
        expect(onListKey('results', 'escape', 0, 3)).toEqual({ kind: 'close' });
    });
});

describe('onListKey for the keys that work in either mode', () => {
    it.each([
        ['page-up', { kind: 'page', step: -1 }],
        ['page-down', { kind: 'page', step: 1 }],
        ['preferences', { kind: 'preferences', keys: false }],
        ['shortcuts', { kind: 'preferences', keys: true }],
    ] as const)('answers %s without a selection or in the action list', (key, outcome) => {
        expect(onListKey('results', key, -1, 0)).toEqual(outcome);
        expect(onListKey('actions', key, 1, 2)).toEqual(outcome);
    });
});

describe('onListKey in the action list', () => {
    it('moves to the next action', () => {
        expect(onListKey('actions', 'down', 0, 2)).toEqual({ kind: 'move', selected: 1 });
    });

    it('stops at the last action', () => {
        expect(onListKey('actions', 'down', 1, 2)).toEqual({ kind: 'move', selected: 1 });
    });

    it('runs the selected action on Enter', () => {
        expect(onListKey('actions', 'enter', 1, 2)).toEqual({ kind: 'run', selected: 1 });
    });

    it('goes back to the results on Escape', () => {
        expect(onListKey('actions', 'escape', 1, 2)).toEqual({ kind: 'show-results' });
    });

    it('goes back to the results on Tab', () => {
        expect(onListKey('actions', 'tab', 0, 2)).toEqual({ kind: 'show-results' });
    });

    it('goes back to the results on Menu or Shift+F10', () => {
        expect(onListKey('actions', 'menu', 0, 2)).toEqual({ kind: 'show-results' });
    });

    it('goes back to the results on Menu or Shift+F10 without a selection', () => {
        expect(onListKey('actions', 'menu', -1, 2)).toEqual({ kind: 'show-results' });
    });
});

describe('droppedSecondaryClick', () => {
    it('shows the actions of a listed result', () => {
        expect(droppedSecondaryClick('results', 2)).toBeNull();
    });

    it('drops the click when the action list is already shown', () => {
        expect(droppedSecondaryClick('actions', 2)).toBe('the action list is already shown');
    });

    it('drops the click when the result is no longer listed', () => {
        expect(droppedSecondaryClick('results', -1)).toBe('the result is no longer listed');
    });
});

describe('onListKey with F9', () => {
    it.each(['results', 'actions'] as const)('opens or closes the preview in the %s', (mode) => {
        expect(onListKey(mode, 'preview', -1, 0)).toEqual({ kind: 'toggle-preview' });
    });
});

describe('actionKey', () => {
    it('shows F9 for Show or Hide Preview', () => {
        expect(actionKey('toggle-preview')).toBe('f9');
    });

    it('shows Ctrl+Enter for New Window', () => {
        expect(actionKey('new-window')).toBe('ctrl-enter');
    });

    it.each(['open', 'quit', 'copy', 'launch-search', 'set-alias'] as const)(
        'shows no key for %s',
        (action) => {
            expect(actionKey(action)).toBeNull();
        },
    );
});
