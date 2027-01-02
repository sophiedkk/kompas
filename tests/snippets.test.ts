import { describe, expect, it } from 'vitest';

import {
    changeSnippets,
    checkSnippet,
    firstLine,
    listSnippets,
    parseSnippetEntries,
    PREVIEW_LIMIT,
    previewText,
    rankSnippets,
    readSnippets,
    ROW_LIMIT,
    savedId,
    type Snippet,
    snippetQuery,
    TEXT_LIMIT_BYTES,
    toSnippetEntry,
} from '../src/lib/snippets.js';

const ADDRESS: Snippet = { id: 'id-1', name: 'Invented address', text: 'Lantern Row 4\n9999 ZZ' };
const GREETING: Snippet = { id: 'id-2', name: 'Greeting', text: 'Kind regards,\nA. Invented' };
const FINE = { id: null, name: null, text: null };

describe('parseSnippetEntries', () => {
    it('reads each entry as id, name and text', () => {
        expect(parseSnippetEntries([['id-9', 'Name', 'Text']])).toEqual([
            { id: 'id-9', name: 'Name', text: 'Text' },
        ]);
    });

    it.each([
        ['no list', 'text'],
        ['an entry with two fields', [['id', 'name']]],
        ['a number', [['id', 'name', 7]]],
    ])('refuses %s', (_what, value) => {
        expect(() => parseSnippetEntries(value)).toThrow('not a list of three texts');
    });

    it('writes an entry back as it was read', () => {
        expect(toSnippetEntry(ADDRESS)).toEqual(['id-1', 'Invented address', ADDRESS.text]);
    });
});

describe('checkSnippet', () => {
    it('accepts a snippet that holds the rules', () => {
        expect(checkSnippet(ADDRESS, [GREETING])).toEqual(FINE);
    });

    it('lets two snippets share a name', () => {
        expect(checkSnippet({ ...ADDRESS, id: 'id-3' }, [ADDRESS])).toEqual(FINE);
    });

    it.each(['', '   '])('refuses the empty name %j', (name) => {
        expect(checkSnippet({ ...ADDRESS, name }, []).name).toBe('empty');
    });

    it.each(['a\nb', 'a\r\nb', 'a\rb', 'a\u2028b', 'a\u0085b'])(
        'refuses the name %j of two lines',
        (name) => {
            expect(checkSnippet({ ...ADDRESS, name }, []).name).toBe('lines');
        },
    );

    it('refuses an empty text', () => {
        expect(checkSnippet({ ...ADDRESS, text: '' }, []).text).toBe('empty');
    });

    it('keeps a text of line breaks alone, which is pasted as written', () => {
        expect(checkSnippet({ ...ADDRESS, text: '\n' }, []).text).toBeNull();
    });

    it.each([
        ['one byte', 'a', 1],
        ['two bytes', 'é', 2],
        ['three bytes', '€', 3],
        ['four bytes', '😀', 4],
    ])('counts a character of %s in UTF-8', (_what, char, bytes) => {
        const fits = char.repeat(TEXT_LIMIT_BYTES / bytes - (TEXT_LIMIT_BYTES % bytes));
        const room = TEXT_LIMIT_BYTES - Math.floor(TEXT_LIMIT_BYTES / bytes) * bytes;
        const full = char.repeat(Math.floor(TEXT_LIMIT_BYTES / bytes)) + 'a'.repeat(room);
        expect(checkSnippet({ ...ADDRESS, text: fits }, []).text).toBeNull();
        expect(checkSnippet({ ...ADDRESS, text: full }, []).text).toBeNull();
        expect(checkSnippet({ ...ADDRESS, text: `${full}a` }, []).text).toBe('too-long');
    });

    it('refuses an empty id', () => {
        expect(checkSnippet({ ...ADDRESS, id: '' }, []).id).toBe('empty');
    });

    it('refuses an id that another snippet has', () => {
        expect(checkSnippet({ ...GREETING, id: 'id-1' }, [ADDRESS]).id).toBe('taken');
    });
});

describe('readSnippets', () => {
    it('keeps the valid snippets and counts the others', () => {
        const entries = [
            ADDRESS,
            { id: '', name: 'No id', text: 'x' },
            { id: 'id-4', name: '', text: 'x' },
            { id: 'id-5', name: 'No text', text: '' },
            { id: 'id-1', name: 'Same id', text: 'x' },
            GREETING,
        ];
        expect(readSnippets(entries)).toEqual({ snippets: [ADDRESS, GREETING], skipped: 4 });
    });

    it('gives an id to the first valid snippet that has it', () => {
        const broken = { id: 'id-1', name: '', text: 'x' };
        expect(readSnippets([broken, ADDRESS]).snippets).toEqual([ADDRESS]);
    });
});

describe('changeSnippets', () => {
    it('replaces the snippet that was edited, not its namesake', () => {
        const namesake = { ...ADDRESS, id: 'id-3' };
        const next = { ...namesake, text: 'New' };
        expect(changeSnippets([ADDRESS, namesake], namesake, next)).toEqual([ADDRESS, next]);
    });
});

describe('savedId', () => {
    const fresh = (): string => 'id-new';

    it('gives a new snippet a fresh id', () => {
        expect(savedId([ADDRESS], null, fresh)).toBe('id-new');
    });

    it('keeps the id of an edited snippet', () => {
        expect(savedId([ADDRESS, GREETING], GREETING, fresh)).toBe('id-2');
    });

    it('repairs a snippet without an id', () => {
        expect(savedId([ADDRESS], { ...GREETING, id: '' }, fresh)).toBe('id-new');
    });

    it('repairs the second snippet of an id and leaves the first its own', () => {
        const second = { ...GREETING, id: 'id-1' };
        expect(savedId([ADDRESS, second], second, fresh)).toBe('id-new');
        expect(savedId([ADDRESS, second], ADDRESS, fresh)).toBe('id-1');
    });

    it('keeps the id of a snippet that another tool removed meanwhile', () => {
        expect(savedId([], GREETING, fresh)).toBe('id-2');
    });
});

describe('snippetQuery', () => {
    it.each([
        [';', ''],
        ['  ;', ''],
        [';addr', 'addr'],
        ['; invented address ', 'invented address'],
    ])('reads %j', (query, typed) => {
        expect(snippetQuery(query)).toBe(typed);
    });

    it.each(['', 'a;b', '!;'])('leaves %j alone', (query) => {
        expect(snippetQuery(query)).toBeNull();
    });
});

describe('rankSnippets', () => {
    it('lists the snippets whose name matches, the best tier first', () => {
        const other = { id: 'id-3', name: 'Old greeting', text: 'x' };
        const ranked = rankSnippets('greet', [other, ADDRESS, GREETING]);
        expect(ranked.map(({ snippet }) => snippet)).toEqual([GREETING, other]);
    });

    it('matches no text', () => {
        expect(rankSnippets('lantern', [ADDRESS])).toEqual([]);
    });
});

describe('listSnippets', () => {
    const many = Array.from({ length: 7 }, (_item, index) => ({
        id: `id-${String(index)}`,
        name: index < 6 ? `Note ${String(index)}` : 'Last note',
        text: 'x',
    }));

    it('lists all of them in their order without words', () => {
        expect(listSnippets('', many, 7)).toEqual({ listed: many, more: 0 });
    });

    it('stops at the limit and counts the rest', () => {
        expect(listSnippets('', many, 5)).toEqual({ listed: many.slice(0, 5), more: 2 });
    });

    it('searches the ones beyond the limit too', () => {
        expect(listSnippets('last', many, 5)).toEqual({ listed: many.slice(6), more: 0 });
        expect(listSnippets('note', many, 5)).toEqual({ listed: many.slice(0, 5), more: 2 });
    });
});

describe('firstLine', () => {
    it('gives the first line with content', () => {
        expect(firstLine('\n  \n\tKind regards,\nsecond')).toBe('Kind regards,');
    });

    it('shows control and direction characters as a name does', () => {
        expect(firstLine('a\tb\u202Ec')).toBe('a bc');
    });

    it('passes over a line of invisible characters alone', () => {
        expect(firstLine('\u202E\u2066\nshown')).toBe('shown');
    });

    it('cuts a long line at the limit without splitting a character', () => {
        expect(firstLine('😀'.repeat(TEXT_LIMIT_BYTES))).toBe('😀'.repeat(ROW_LIMIT));
    });

    it('is empty for a text without content', () => {
        expect(firstLine(' \n\r\n')).toBe('');
    });
});

describe('previewText', () => {
    it('keeps the lines, their indent and empty lines', () => {
        expect(previewText('a\r\n\n  b')).toBe('a\n\n  b');
    });

    it('cleans each line and keeps the breaks', () => {
        expect(previewText('a\u202Eb\tc\rd')).toBe('ab c\nd');
    });

    it('stops after 12 lines', () => {
        const lines = Array.from({ length: 20 }, (_item, index) => `line ${String(index + 1)}`);
        expect(previewText(lines.join('\n'))).toBe(lines.slice(0, 12).join('\n'));
    });

    it('stops at 2,000 characters, the breaks included', () => {
        const shown = previewText(`${'a'.repeat(1500)}\n${'b'.repeat(1500)}`);
        expect(shown).toBe(`${'a'.repeat(1500)}\n${'b'.repeat(PREVIEW_LIMIT - 1501)}`);
    });

    it('adds nothing after a first line of the whole limit', () => {
        expect(previewText(`${'a'.repeat(PREVIEW_LIMIT)}\nb`)).toBe('a'.repeat(PREVIEW_LIMIT));
    });
});
