import { describe, expect, it } from 'vitest';

import { matchRanges } from '../src/lib/match.js';
import { matchWindows, type WindowCandidate } from '../src/lib/windows.js';

function win(title: string, mru: number, extra: Partial<WindowCandidate> = {}): WindowCandidate {
    return {
        id: `window:${String(mru + 100)}`,
        title,
        appId: null,
        appName: null,
        appKeywords: [],
        appGenericName: null,
        mru,
        ...extra,
    };
}

function titles(query: string, windows: readonly WindowCandidate[], limit = 8): string[] {
    return matchWindows(query, windows, limit).map((window) => window.title);
}

describe('matchWindows ranking', () => {
    it('ranks a title prefix above a word start in the title', () => {
        const windows = [win('Draft notes', 0), win('Notes on birds', 1)];
        expect(titles('note', windows)).toEqual(['Notes on birds', 'Draft notes']);
    });

    it('ranks a word start in the title above a substring of the title', () => {
        const windows = [win('Footnote list', 0), win('Draft notes', 1)];
        expect(titles('note', windows)).toEqual(['Draft notes', 'Footnote list']);
    });

    it('counts a word that starts after punctuation as a word start', () => {
        const windows = [win('Footnote list', 0), win('plan.notes', 1)];
        expect(titles('note', windows)).toEqual(['plan.notes', 'Footnote list']);
    });

    it('orders windows of the same tier by most recent use', () => {
        const windows = [win('Notes B', 2), win('Notes A', 0), win('Notes C', 1)];
        expect(titles('notes', windows)).toEqual(['Notes A', 'Notes C', 'Notes B']);
    });

    it('orders windows of the same tier and use by id', () => {
        const windows = [
            win('Notes B', 0, { id: 'window:9' }),
            win('Notes A', 0, { id: 'window:12' }),
        ];
        expect(titles('notes', windows)).toEqual(['Notes A', 'Notes B']);
    });

    it('ignores case and accents in title and query', () => {
        expect(titles('CAFE', [win('Café menu', 0)])).toEqual(['Café menu']);
        expect(titles('café', [win('CAFE MENU', 0)])).toEqual(['CAFE MENU']);
    });

    it('trims the query', () => {
        expect(titles('  menu ', [win('Café menu', 0)])).toEqual(['Café menu']);
    });

    it('returns nothing for an empty query', () => {
        expect(titles('', [win('Café menu', 0)])).toEqual([]);
    });

    it('returns nothing for a blank query', () => {
        expect(titles('   ', [win('Café menu', 0)])).toEqual([]);
    });

    it('returns no window that matches nowhere', () => {
        expect(titles('zzz', [win('Café menu', 0)])).toEqual([]);
    });

    it('does not match the app id', () => {
        expect(titles('editor', [win('Café menu', 0, { appId: 'editor.desktop' })])).toEqual([]);
    });

    it('lists a window whose app name matches when its title does not', () => {
        const windows = [win('user@host: ~', 0, { appId: 'console.desktop', appName: 'Console' })];
        expect(titles('console', windows)).toEqual(['user@host: ~']);
    });

    it('lists a window whose app keyword matches when its title and app name do not', () => {
        const owner = {
            appId: 'console.desktop',
            appName: 'Console',
            appKeywords: ['shell', 'terminal'],
        };
        expect(titles('termin', [win('user@host: ~', 0, owner)])).toEqual(['user@host: ~']);
    });

    it('ranks a title substring above an app-name match', () => {
        const windows = [
            win('user@host: ~', 0, { appName: 'Console' }),
            win('Console tips', 1, { appName: 'Browser' }),
        ];
        expect(titles('console', windows)).toEqual(['Console tips', 'user@host: ~']);
    });

    it('ranks an app-name match above an app-keyword match', () => {
        const windows = [
            win('Draft', 0, { appName: 'Writer', appKeywords: ['console'] }),
            win('user@host: ~', 1, { appName: 'Console' }),
        ];
        expect(titles('console', windows)).toEqual(['user@host: ~', 'Draft']);
    });

    it('orders app-name matches by most recent use', () => {
        const windows = [
            win('Second', 1, { appName: 'Console' }),
            win('First', 0, { appName: 'Console' }),
        ];
        expect(titles('console', windows)).toEqual(['First', 'Second']);
    });

    it('ignores case and accents in the app name and keywords', () => {
        expect(titles('cafe', [win('Menu', 0, { appName: 'CAFÉ' })])).toEqual(['Menu']);
        expect(titles('CAFE', [win('Menu', 0, { appKeywords: ['café'] })])).toEqual(['Menu']);
    });

    it('matches a window by its app generic name, below its app keywords', () => {
        const windows = [
            win('Reading list', 0, { appName: 'Ferret', appGenericName: 'Web Browser' }),
            win('Bookmarks', 1, { appName: 'Otter', appKeywords: ['browser'] }),
        ];
        expect(titles('browser', windows)).toEqual(['Bookmarks', 'Reading list']);
    });

    it('ignores case and accents in the app generic name', () => {
        expect(
            titles('editeur', [win('Notes', 0, { appGenericName: 'Éditeur de Texte' })]),
        ).toEqual(['Notes']);
    });

    it('matches a window without an app on its title only', () => {
        expect(titles('console', [win('user@host: ~', 0)])).toEqual([]);
        expect(titles('host', [win('user@host: ~', 0)])).toEqual(['user@host: ~']);
    });

    it('keeps at most limit windows, best first', () => {
        const windows = [win('Notes C', 2), win('Notes A', 0), win('Notes B', 1)];
        expect(titles('notes', windows, 2)).toEqual(['Notes A', 'Notes B']);
    });

    it('returns nothing for a limit below one', () => {
        expect(titles('notes', [win('Notes A', 0)], 0)).toEqual([]);
        expect(titles('notes', [win('Notes A', 0)], -1)).toEqual([]);
    });
});

describe('window title ranges', () => {
    it('returns the word of the title that the title rank matched', () => {
        const window = win('Quarterly report - Editor', 0);
        expect(titles('report', [window])).toEqual(['Quarterly report - Editor']);
        expect(matchRanges(window.title, 'report')).toEqual([{ start: 10, end: 16 }]);
    });

    it('returns nothing in the title of a window that matched on its app name', () => {
        const window = win('Untitled', 0, { appId: 'notes.desktop', appName: 'Notes' });
        expect(titles('notes', [window])).toEqual(['Untitled']);
        expect(matchRanges(window.title, 'notes')).toEqual([]);
    });
});

describe('matchWindows word by word', () => {
    const editor = { appName: 'Invented Editor', appKeywords: ['prose'] };

    it('ranks title word starts, then title words, then words over all fields', () => {
        const windows = [
            win('Plan', 0, { appName: 'Draft Notes' }),
            win('Footnote redraft', 1),
            win('Draft of notes', 2),
        ];
        expect(titles('note draft', windows)).toEqual([
            'Draft of notes',
            'Footnote redraft',
            'Plan',
        ]);
    });

    it('matches words spread over the title and the app', () => {
        expect(titles('editor prose report', [win('Report', 0, editor)])).toEqual(['Report']);
    });

    it('ranks a whole match of the app name above a word match of the title', () => {
        const windows = [
            win('Editor, invented', 0),
            win('Plan', 1, { appName: 'Invented Editor' }),
        ];
        expect(titles('invented editor', windows)).toEqual(['Plan', 'Editor, invented']);
    });

    it('returns no window when one word is missing', () => {
        expect(titles('report zzz', [win('Report', 0, editor)])).toEqual([]);
    });
});
