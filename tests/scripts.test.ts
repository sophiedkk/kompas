import { describe, expect, it } from 'vitest';

import { actionsFor, recordsPick } from '../src/lib/actions.js';
import { loggableId } from '../src/lib/contain.js';
import { isScriptResultId, scriptFileName, scriptResultId } from '../src/lib/result-id.js';
import {
    checkScriptFile,
    firstByName,
    type FileToCheck,
    isScriptName,
    isWorldWritable,
    type ListedScript,
    listScripts,
    parseApprovals,
    parseScriptSettings,
    rankScripts,
    SCRIPT_BYTES,
    SCRIPT_LIMIT,
    type ScriptFile,
    approvalState,
    withApproval,
} from '../src/lib/scripts.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const script = (...lines: string[]) => ['#!/bin/sh', ...lines, 'true'].join('\n');
const settings = (...lines: string[]) => parseScriptSettings(script(...lines));

function file(fileName: string, checksum: string, ...lines: string[]): ScriptFile {
    return { fileName, checksum, settings: settings(...lines) };
}

describe('parseScriptSettings', () => {
    it('reads the title', () => {
        expect(settings('# kompas.title: Add to Groceries').title).toBe('Add to Groceries');
    });

    it('reads the description', () => {
        expect(settings('# kompas.description: Adds a line').description).toBe('Adds a line');
    });

    it('reads the keywords, split at semicolons', () => {
        expect(settings('# kompas.keywords: shopping; food;;').keywords).toEqual([
            'shopping',
            'food',
        ]);
    });

    it('reads the hint of a script that asks for text', () => {
        expect(settings('# kompas.text: What to add').hint).toBe('What to add');
    });

    it('keeps an empty hint, which still asks for text', () => {
        expect(settings('# kompas.text:').hint).toBe('');
        expect(settings().hint).toBeNull();
    });

    it('reads the output mode', () => {
        expect(settings('# kompas.output: message').message).toBe(true);
    });

    it('ignores an output mode it does not know', () => {
        expect(settings('# kompas.output: window').message).toBe(false);
    });

    it.each(['#', '//', '--'])('reads a setting in a comment that starts with %s', (mark) => {
        expect(settings(`  ${mark}kompas.title: Marked`).title).toBe('Marked');
    });

    it('ignores a setting outside a comment', () => {
        expect(settings('echo kompas.title: No').title).toBeNull();
    });

    it('ignores an unknown setting', () => {
        expect(settings('# kompas.icon: firefox')).toEqual(settings());
    });

    it('keeps the first of a setting given twice', () => {
        expect(settings('# kompas.title: One', '# kompas.title: Two').title).toBe('One');
    });

    it('reads the first 50 lines only', () => {
        const lines = Array.from({ length: 48 }, () => '#');
        expect(settings(...lines, '# kompas.title: Last').title).toBe('Last');
        expect(settings(...lines, '#', '# kompas.title: Late').title).toBeNull();
    });

    it('ignores an empty title', () => {
        expect(settings('# kompas.title:   ').title).toBeNull();
    });

    it('drops direction and format characters and turns control characters into spaces', () => {
        const title = settings('# kompas.title: a\u202Eb\u200Bc\u00ADd\te\u2028f\u0007g').title;
        expect(title).toBe('abcd e f g');
    });

    it('reads settings of lines that end in CR LF', () => {
        expect(parseScriptSettings('#!/bin/sh\r\n# kompas.title: Dos\r\n').title).toBe('Dos');
    });

    it.each([
        ['title', 'title', 80],
        ['description', 'description', 200],
        ['text', 'hint', 80],
    ] as const)('cuts %s at its limit, by characters', (key, field, limit) => {
        const value = settings(`# kompas.${key}: ${'\u{1F600}'.repeat(limit + 5)}`)[field];
        expect(value).toBe('\u{1F600}'.repeat(limit));
    });
});

describe('checkScriptFile', () => {
    const fine: FileToCheck = {
        fileName: 'invented.sh',
        bytes: bytes(script()),
        ownedByYou: true,
        mode: 0o100755,
    };
    const refusal = (change: Partial<FileToCheck>) => {
        const checked = checkScriptFile({ ...fine, ...change });
        return 'refusal' in checked ? checked.refusal : null;
    };
    const padded = (length: number) => bytes('#!'.padEnd(length, 'x'));

    it('gives the text of a file that can be approved', () => {
        expect(checkScriptFile(fine)).toEqual({ text: script() });
    });

    it('takes 64 KiB and refuses a byte more', () => {
        expect(refusal({ bytes: padded(SCRIPT_BYTES) })).toBeNull();
        expect(refusal({ bytes: padded(SCRIPT_BYTES + 1) })).toBe('too-large');
    });

    it('refuses bytes that are not UTF-8', () => {
        expect(refusal({ bytes: new Uint8Array([0x23, 0x21, 0xff]) })).toBe('not-utf-8');
    });

    it('refuses a NUL character', () => {
        expect(refusal({ bytes: bytes('#!/bin/sh\n\0') })).toBe('nul');
    });

    it.each(['echo', '\uFEFF#!/bin/sh', ' #!/bin/sh', ''])(
        'refuses a file that does not start with #!: %j',
        (text) => {
            expect(refusal({ bytes: bytes(text) })).toBe('no-interpreter');
        },
    );

    it.each(['a\nb', 'a\u202Eb', 'a\u0007', 'a\u2028b'])('refuses the name %j', (fileName) => {
        expect(refusal({ fileName })).toBe('unsafe-name');
    });

    it('refuses a file of another user', () => {
        expect(refusal({ ownedByYou: false })).toBe('other-owner');
    });

    it('refuses a file that any user may write', () => {
        expect(refusal({ mode: 0o100757 })).toBe('world-writable');
        expect(refusal({ mode: 0o100775 })).toBeNull();
    });
});

describe('the files of the folder', () => {
    it('skips hidden files and backups', () => {
        expect(['a.sh', '.a.sh', 'a.sh~'].map(isScriptName)).toEqual([true, false, false]);
    });

    it('takes the first 200 by name', () => {
        const entries = Array.from({ length: SCRIPT_LIMIT + 3 }, (_item, number) => ({
            name: `s${String(SCRIPT_LIMIT + 3 - number).padStart(3, '0')}`,
        }));
        const names = firstByName(entries).map(({ name }) => name);
        expect(names).toHaveLength(SCRIPT_LIMIT);
        expect([names[0], names.at(-1)]).toEqual(['s001', 's200']);
    });

    it('knows a folder that any user may write', () => {
        expect([isWorldWritable(0o40777), isWorldWritable(0o40755)]).toEqual([true, false]);
    });
});

describe('parseApprovals', () => {
    it('gives the checksum of each name, the first of two', () => {
        const approvals = parseApprovals([
            ['a', '1'],
            ['a', '2'],
        ]);
        expect([...approvals]).toEqual([['a', '1']]);
    });

    it.each([null, 'a', [['a']], [['a', 1]]])('throws for %j', (value) => {
        expect(() => parseApprovals(value)).toThrow('the approved scripts are not a list');
    });
});

describe('listScripts', () => {
    const one = file(
        'one.sh',
        'aaa',
        '# kompas.title: Zulu',
        '# kompas.description: Invented',
        '# kompas.keywords: lamp',
    );

    it('shows the settings of an approved script', () => {
        expect(listScripts([one], new Map([['one.sh', 'aaa']]))).toEqual([
            {
                fileName: 'one.sh',
                approved: true,
                name: 'Zulu',
                description: 'Invented',
                keywords: ['lamp'],
                hint: null,
            },
        ]);
    });

    it.each([
        ['without an approval', new Map<string, string>()],
        ['that changed', new Map([['one.sh', 'bbb']])],
        ['with the approval of another name', new Map([['two.sh', 'aaa']])],
    ])('shows only the file name of a script %s', (_what, approvals) => {
        expect(listScripts([one], approvals)).toEqual([
            {
                fileName: 'one.sh',
                approved: false,
                name: 'one.sh',
                description: null,
                keywords: [],
                hint: null,
            },
        ]);
    });

    it('gives the hint of a script that asks, once approved', () => {
        const asks = file('asks.sh', 'd', '# kompas.text: What to add');
        const hints = [new Map([['asks.sh', 'd']]), new Map<string, string>()].map(
            (approvals) => listScripts([asks], approvals)[0]?.hint,
        );
        expect(hints).toEqual(['What to add', null]);
    });

    it('names an approved script without a title by its file name', () => {
        const plain = file('plain.sh', 'c');
        expect(listScripts([plain], new Map([['plain.sh', 'c']]))[0]?.name).toBe('plain.sh');
    });

    it('cleans a file name', () => {
        expect(listScripts([file('a\u200Bb.sh', 'c')], new Map())[0]?.name).toBe('ab.sh');
    });

    it('shows the file names of approved scripts that share a title', () => {
        const title = '# kompas.title: Same';
        const files = [
            file('a.sh', '1', title),
            file('b.sh', '2', title),
            file('c.sh', '3', title),
        ];
        const approvals = new Map([
            ['a.sh', '1'],
            ['b.sh', '2'],
        ]);
        expect(listScripts(files, approvals).map(({ description }) => description)).toEqual([
            'a.sh',
            'b.sh',
            null,
        ]);
    });
});

describe('rankScripts', () => {
    const approved: ListedScript = {
        fileName: 'grocery-add.sh',
        approved: true,
        name: 'Zulu list',
        description: null,
        keywords: ['shopping'],
        hint: null,
    };
    const other: ListedScript = {
        fileName: 'other-shopping.sh',
        approved: false,
        name: 'other-shopping.sh',
        description: null,
        keywords: [],
        hint: null,
    };
    const found = (query: string) =>
        rankScripts(query, [approved, other]).map(({ script: { fileName } }) => fileName);

    it('finds an approved script by title', () => {
        expect(found('zulu')).toEqual(['grocery-add.sh']);
    });

    it('finds an approved script by keyword and an unapproved one by file name', () => {
        expect(found('shopping')).toEqual(['other-shopping.sh', 'grocery-add.sh']);
    });

    it('finds an approved script by file name', () => {
        expect(found('grocery')).toEqual(['grocery-add.sh']);
    });

    it('finds nothing for an empty query', () => {
        expect(found(' ')).toEqual([]);
    });
});

describe('a script result', () => {
    it('has an id from its file name, which is not loggable', () => {
        const id = scriptResultId('a: b.sh');
        expect([isScriptResultId(id), scriptFileName(id)]).toEqual([true, 'a: b.sh']);
        expect(loggableId(id)).toBe('script');
    });

    it('offers Run, Set Alias and Set Hotkey once approved', () => {
        expect(actionsFor({ kind: 'script', approved: true, asks: false })).toEqual([
            'run-script',
            'set-alias',
            'set-hotkey',
        ]);
    });

    it('offers only Approve before that', () => {
        expect(actionsFor({ kind: 'script', approved: false, asks: false })).toEqual([
            'approve-script',
        ]);
    });

    it('records no pick', () => {
        expect([recordsPick('run-script'), recordsPick('approve-script')]).toEqual([false, false]);
    });
});

describe('approvalState', () => {
    const file = { fileName: 'zq.sh', checksum: 'aaa' };

    it.each([
        ['new', new Map<string, string>()],
        ['new', new Map([['other.sh', 'aaa']])],
        ['approved', new Map([['zq.sh', 'aaa']])],
        ['changed', new Map([['zq.sh', 'bbb']])],
        ['changed', new Map([['zq.sh', '']])],
    ])('is %s for %j', (state, approvals) => {
        expect(approvalState(file, approvals)).toBe(state);
    });

    it('asks again for an older version', () => {
        const approvals = new Map(withApproval(new Map([['zq.sh', 'aaa']]), 'zq.sh', 'bbb'));
        expect(approvalState(file, approvals)).toBe('changed');
    });
});

describe('withApproval', () => {
    const approvals = new Map([
        ['one.sh', 'aaa'],
        ['two.sh', 'bbb'],
    ]);

    it('puts the checksum in place of the entry of the name', () => {
        expect(withApproval(approvals, 'one.sh', 'ccc')).toEqual([
            ['two.sh', 'bbb'],
            ['one.sh', 'ccc'],
        ]);
    });

    it('removes the entry for null', () => {
        expect(withApproval(approvals, 'one.sh', null)).toEqual([['two.sh', 'bbb']]);
    });

    it('leaves the others for a name without an entry', () => {
        expect(withApproval(approvals, 'gone.sh', null)).toEqual([...approvals]);
    });
});
