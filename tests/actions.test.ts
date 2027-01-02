import { describe, expect, it } from 'vitest';

import {
    actionsFor,
    opensView,
    chosenAction,
    chosenRow,
    hasOtherActions,
    recordsPick,
} from '../src/lib/actions.js';

const FILES = 'org.gnome.Nautilus.desktop';

function provider(
    overrides: Partial<{
        desktopId: string;
        scheme: string | null;
        hasPath: boolean;
        clipboardText: string | null;
    }>,
) {
    return {
        kind: 'provider' as const,
        desktopId: 'local.invented.Provider.desktop',
        scheme: null,
        hasPath: false,
        clipboardText: null,
        ...overrides,
    };
}

describe('actionsFor', () => {
    it('offers a snippet Paste first, then Copy and Set Alias', () => {
        expect(actionsFor({ kind: 'snippet' })).toEqual([
            'paste',
            'copy',
            'set-alias',
            'set-hotkey',
            'toggle-preview',
        ]);
    });

    it('offers a stopped app Open, New window and Set Alias', () => {
        expect(actionsFor({ kind: 'app', running: false, described: false })).toEqual([
            'open',
            'new-window',
            'set-alias',
            'set-hotkey',
        ]);
    });

    it('adds Quit before Set Alias for a running app', () => {
        expect(actionsFor({ kind: 'app', running: true, described: false })).toEqual([
            'open',
            'new-window',
            'quit',
            'set-alias',
            'set-hotkey',
            'toggle-preview',
        ]);
    });

    it('offers a window Switch and Close', () => {
        expect(actionsFor({ kind: 'window', closable: true })).toEqual(['switch', 'close']);
    });

    it('leaves out Close for a window that cannot close', () => {
        expect(actionsFor({ kind: 'window', closable: false })).toEqual(['switch']);
    });

    it('offers a local Files result all its actions', () => {
        const facts = provider({ desktopId: FILES, scheme: 'file', hasPath: true });
        expect(actionsFor(facts)).toEqual([
            'open',
            'show-in-files',
            'copy-path',
            'toggle-preview',
            'launch-search',
        ]);
    });

    it('leaves out Copy path for a Files result without a local path', () => {
        const facts = provider({ desktopId: FILES, scheme: 'trash', hasPath: false });
        expect(actionsFor(facts)).toEqual(['open', 'show-in-files', 'launch-search']);
    });

    it('offers only Open for a Files result whose id has no scheme', () => {
        const facts = provider({ desktopId: FILES, scheme: null });
        expect(actionsFor(facts)).toEqual(['open', 'launch-search']);
    });

    it('gives the Files actions only to the Files provider', () => {
        const facts = provider({ scheme: 'file', hasPath: true });
        expect(actionsFor(facts)).toEqual(['open', 'launch-search']);
    });

    it('makes Paste back the default of a result with clipboard text', () => {
        const facts = provider({ clipboardText: '−12.75 €' });
        expect(actionsFor(facts)).toEqual(['paste', 'copy', 'launch-search']);
    });

    it.each(['ls\n', 'ls\r', 'a\tb', '\u001b[A', 'a\u2028b', 'a\u2029b', 'a\u0085b'])(
        'offers only Copy for the clipboard text %j',
        (clipboardText) => {
            expect(actionsFor(provider({ clipboardText }))).toEqual(['copy', 'launch-search']);
        },
    );

    it('offers Open and Search in for any other provider result', () => {
        expect(actionsFor(provider({}))).toEqual(['open', 'launch-search']);
    });
});

describe('hasOtherActions', () => {
    it('is true for a result with a second action', () => {
        expect(hasOtherActions(['open', 'new-window'])).toBe(true);
    });

    it('is false for a result with only its default action', () => {
        expect(hasOtherActions(['turn-on'])).toBe(false);
    });

    it('is false for a result without actions', () => {
        expect(hasOtherActions([])).toBe(false);
    });
});

describe('chosenAction', () => {
    it('runs the default without Ctrl', () => {
        expect(chosenAction(['open', 'new-window'], false)).toBe('open');
    });

    it('runs New window with Ctrl where it is offered', () => {
        expect(chosenAction(['open', 'new-window'], true)).toBe('new-window');
    });

    it('runs the default with Ctrl where New window is not offered', () => {
        expect(chosenAction(['switch', 'close'], true)).toBe('switch');
    });

    it('never runs Forget Picks as the default', () => {
        expect(chosenAction(['forget-picks'], false)).toBeNull();
    });

    it('runs nothing for a result without actions', () => {
        expect(chosenAction([], false)).toBeNull();
    });
});

describe('recordsPick for Forget Picks', () => {
    it('records nothing', () => {
        expect(recordsPick('forget-picks')).toBe(false);
    });
});

describe('chosenRow', () => {
    it('runs the selected row without Ctrl', () => {
        expect(chosenRow(['open', 'new-window', 'quit'], 2, false)).toBe(2);
    });

    it('runs New window with Ctrl whichever row is selected', () => {
        expect(chosenRow(['open', 'new-window', 'quit'], 2, true)).toBe(1);
    });

    it('runs the selected row with Ctrl where New window is not offered', () => {
        expect(chosenRow(['switch', 'close'], 1, true)).toBe(1);
    });
});

describe('recordsPick', () => {
    it('records an Open', () => {
        expect(recordsPick('open')).toBe(true);
    });

    it('records a Paste back', () => {
        expect(recordsPick('paste')).toBe(true);
    });

    it('does not record a Quit', () => {
        expect(recordsPick('quit')).toBe(false);
    });

    it('does not record a Close', () => {
        expect(recordsPick('close')).toBe(false);
    });

    it('does not record Search in', () => {
        expect(recordsPick('launch-search')).toBe(false);
    });

    it('does not record a web search', () => {
        expect(recordsPick('search-web')).toBe(false);
    });

    it('does not record a search through a quick link', () => {
        expect(recordsPick('search-link')).toBe(false);
    });

    it('does not record Set Alias', () => {
        expect(recordsPick('set-alias')).toBe(false);
        expect(recordsPick('set-hotkey')).toBe(false);
    });
});

describe('actionsFor a command', () => {
    it('offers Turn off to a command that is on', () => {
        expect(actionsFor({ kind: 'command', state: 'on' })).toEqual([
            'turn-off',
            'set-alias',
            'set-hotkey',
            'toggle-preview',
        ]);
    });

    it('offers Turn on to a command that is off', () => {
        expect(actionsFor({ kind: 'command', state: 'off' })).toEqual([
            'turn-on',
            'set-alias',
            'set-hotkey',
            'toggle-preview',
        ]);
    });

    it('never offers a toggle', () => {
        const offered = [
            ...actionsFor({ kind: 'command', state: 'on' }),
            ...actionsFor({ kind: 'command', state: 'off' }),
        ];
        const switches = offered.filter(
            (action) => !action.startsWith('set-') && action !== 'toggle-preview',
        );
        expect(switches.every((action) => action.startsWith('turn-'))).toBe(true);
    });

    it('offers a command without a state Open and Set Alias', () => {
        expect(actionsFor({ kind: 'command', state: 'none' })).toEqual([
            'open',
            'set-alias',
            'set-hotkey',
            'toggle-preview',
        ]);
    });

    it('runs the default of a command with Ctrl held', () => {
        expect(chosenAction(['turn-on'], true)).toBe('turn-on');
    });
});

describe('a blocked command', () => {
    it('offers the action that names the switch and Set Alias', () => {
        expect(actionsFor({ kind: 'command', state: 'blocked' })).toEqual([
            'show-block',
            'set-alias',
            'set-hotkey',
            'toggle-preview',
        ]);
    });

    it('records no pick for it', () => {
        expect(recordsPick('show-block')).toBe(false);
    });
});

describe('recordsPick for a command', () => {
    it('records Turn on', () => {
        expect(recordsPick('turn-on')).toBe(true);
    });

    it('records Turn off', () => {
        expect(recordsPick('turn-off')).toBe(true);
    });
});

describe('the answer row', () => {
    it('offers Paste, Copy and Open in Calculator', () => {
        expect(actionsFor({ kind: 'answer', canOpen: true })).toEqual([
            'paste-answer',
            'copy-answer',
            'open-calculator',
        ]);
    });

    it('leaves out Open in Calculator when Calculator offers none', () => {
        expect(actionsFor({ kind: 'answer', canOpen: false })).toEqual([
            'paste-answer',
            'copy-answer',
        ]);
    });

    it.each(['paste-answer', 'copy-answer', 'open-calculator'] as const)(
        'records no pick for %s',
        (action) => {
            expect(recordsPick(action)).toBe(false);
        },
    );
});

describe('the preview action', () => {
    const FILES_ID = 'org.gnome.Nautilus.desktop';

    it('is offered for a file URI without a local path', () => {
        const facts = provider({ desktopId: FILES_ID, scheme: 'file', hasPath: false });
        expect(actionsFor(facts)).toEqual([
            'open',
            'show-in-files',
            'toggle-preview',
            'launch-search',
        ]);
    });

    it('is not offered for another scheme', () => {
        const facts = provider({ desktopId: FILES_ID, scheme: 'sftp', hasPath: true });
        expect(actionsFor(facts)).toEqual(['open', 'show-in-files', 'copy-path', 'launch-search']);
    });

    it('records no pick', () => {
        expect(recordsPick('toggle-preview')).toBe(false);
    });
});

describe('Show Preview beside the preview pane', () => {
    it('is the last action of a stopped app with a description', () => {
        expect(actionsFor({ kind: 'app', running: false, described: true }).at(-1)).toBe(
            'toggle-preview',
        );
    });

    it('is not offered for a stopped app without a description', () => {
        expect(actionsFor({ kind: 'app', running: false, described: false })).not.toContain(
            'toggle-preview',
        );
    });

    it('is the last action of a running app without a description', () => {
        expect(actionsFor({ kind: 'app', running: true, described: false }).at(-1)).toBe(
            'toggle-preview',
        );
    });

    it.each(['on', 'off', 'blocked', 'none'] as const)(
        'is the last action of a command in state %s',
        (state) => {
            expect(actionsFor({ kind: 'command', state }).at(-1)).toBe('toggle-preview');
        },
    );

    it('is the last action of a snippet', () => {
        expect(actionsFor({ kind: 'snippet' }).at(-1)).toBe('toggle-preview');
    });

    it.each([true, false])('is the last action of a clipboard item, savable %s', (savable) => {
        expect(actionsFor({ kind: 'clip', savable }).at(-1)).toBe('toggle-preview');
    });

    it('is not offered for a window, whose pane repeats the row', () => {
        expect(actionsFor({ kind: 'window', closable: true })).not.toContain('toggle-preview');
    });

    it('is not offered for an answer, whose pane repeats the row', () => {
        expect(actionsFor({ kind: 'answer', canOpen: true })).not.toContain('toggle-preview');
    });
});

describe('the actions of a clipboard item', () => {
    it('offers Save as Snippet for a text a snippet can hold', () => {
        expect(actionsFor({ kind: 'clip', savable: true })).toEqual([
            'paste-clip',
            'copy-clip',
            'save-snippet',
            'remove-clip',
            'toggle-preview',
        ]);
    });

    it('leaves Save as Snippet out for any other item', () => {
        expect(actionsFor({ kind: 'clip', savable: false })).toEqual([
            'paste-clip',
            'copy-clip',
            'remove-clip',
            'toggle-preview',
        ]);
    });

    it.each(['paste-clip', 'copy-clip', 'save-snippet', 'remove-clip', 'show-history'] as const)(
        'records no pick for %s',
        (action) => {
            expect(recordsPick(action)).toBe(false);
        },
    );
});

describe("an app's own actions", () => {
    it('lists them between New Window and Quit, before the rest', () => {
        expect(
            actionsFor({
                kind: 'app',
                running: true,
                described: false,
                ownActions: ['private', 'profile'],
            }),
        ).toEqual([
            'open',
            'new-window',
            'app-action:private',
            'app-action:profile',
            'quit',
            'set-alias',
            'set-hotkey',
            'toggle-preview',
        ]);
    });

    it('records running one as a pick', () => {
        expect(recordsPick('app-action:private')).toBe(true);
    });
});

// Section 10.16: an address has Open and Copy; a path also Show in Files, first for a program.
describe('the actions of a typed address or path', () => {
    const typed = (target: 'address' | 'path', showsFirst: boolean) =>
        actionsFor({ kind: 'typed', target, showsFirst });

    it('opens or copies an address', () => {
        expect(typed('address', false)).toEqual(['open-typed', 'copy-typed']);
    });

    it('opens a path first', () => {
        expect(typed('path', false)).toEqual(['open-typed', 'show-typed', 'copy-typed']);
    });

    it('shows a program in Files first, and opens it second', () => {
        expect(typed('path', true)).toEqual(['show-typed', 'open-typed', 'copy-typed']);
    });

    it.each(['open-typed', 'show-typed', 'copy-typed'] as const)(
        'records no pick: %s',
        (action) => {
            expect(recordsPick(action)).toBe(false);
        },
    );
});

describe('the actions of a script that asks for text', () => {
    it('asks for the text before it runs', () => {
        expect(actionsFor({ kind: 'script', approved: true, asks: true })).toEqual([
            'ask-script-text',
            'set-alias',
            'set-hotkey',
        ]);
    });

    it('records no pick', () => {
        expect(recordsPick('ask-script-text')).toBe(false);
    });

    it('keeps the popup open only for the actions that open a view', () => {
        const actions = ['ask-script-text', 'show-history', 'run-script', 'open'] as const;
        expect(actions.map(opensView)).toEqual([true, true, false, false]);
    });
});
