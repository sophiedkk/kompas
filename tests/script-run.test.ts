import { describe, expect, it } from 'vitest';

import {
    ALL_SCRIPT_UNITS,
    copyName,
    isRunId,
    type Run,
    runArguments,
    scriptUnit,
    scriptUnitPattern,
    staleCopies,
} from '../src/lib/script-run.js';

const DIGEST = '0123456789abcdef'.repeat(4);
const RUN_ID = 'f'.repeat(32);
const FOLDER = `/run/user/4100/kompas/${RUN_ID}`;

function run(changes: Partial<Run> = {}): Run {
    return {
        unit: scriptUnit(DIGEST, RUN_ID),
        folder: FOLDER,
        copy: `${FOLDER}/script`,
        text: null,
        output: false,
        ...changes,
    };
}

const common = [
    'systemd-run',
    '--user',
    '--quiet',
    `--unit=kompas-script-0123456789abcdef-${RUN_ID}.service`,
    '--description=Kompas script',
    '--slice=app.slice',
    '--expand-environment=no',
    '--property=Type=exec',
    '--property=CollectMode=inactive-or-failed',
    '--property=TasksMax=4096',
    '--property=OOMPolicy=kill',
    '--property=OOMScoreAdjust=200',
    '--property=IgnoreSIGPIPE=no',
    '--property=PartOf=graphical-session.target',
    `--property=ExecStopPost=/usr/bin/rm -rf -- ${FOLDER}`,
];

describe('runArguments', () => {
    it('gives a script that only runs no output, and keeps what it starts', () => {
        expect(runArguments(run())).toEqual([
            ...common,
            '--property=StandardOutput=null',
            '--property=StandardError=null',
            '--property=KillMode=process',
            '--property=RuntimeMaxSec=86400',
            '--',
            `${FOLDER}/script`,
        ]);
    });

    it('waits for a script that shows output and ends all of it after 30 s', () => {
        expect(runArguments(run({ output: true }))).toEqual([
            ...common,
            '--wait',
            '--pipe',
            '--property=KillMode=control-group',
            '--property=RuntimeMaxSec=30',
            '--property=TimeoutStopSec=5',
            '--',
            `${FOLDER}/script`,
        ]);
    });

    it.each([
        ['starts with a dash', '--user=root'],
        ['holds systemd specifiers', '%h %n 100%'],
        ['holds variables', '$HOME ${PATH} $$'],
        ['holds quotes and backslashes', `'a' "b" \\n ; c`],
        ['holds a line break', 'one\ntwo'],
        ['is 4 KiB', 'x'.repeat(4096)],
        ['is empty', ''],
    ])('passes a text that %s as the one argument after the copy', (_name, text) => {
        const args = runArguments(run({ text }));
        expect(args.slice(args.indexOf('--'))).toEqual(['--', `${FOLDER}/script`, text]);
        expect(args.filter((arg) => arg === '--expand-environment=no')).toHaveLength(1);
        expect(args.indexOf('--expand-environment=no')).toBeLessThan(args.indexOf('--'));
    });

    it.each(['/run/user/4100/a b', '/tmp/$HOME', '/tmp/%h', '/tmp/a;b', "/tmp/'", 'relative'])(
        'refuses the folder %s, which systemd would read',
        (folder) => {
            expect(() => runArguments(run({ folder }))).toThrow('systemd reads');
        },
    );
});

describe('copyName', () => {
    it.each([
        ['backup.sh', 'script.sh'],
        ['a.b.Py3', 'script.Py3'],
        ['tool.abcdefghij', 'script.abcdefghij'],
        ['tool.abcdefghijk', 'script'],
        ['plain', 'script'],
        ['odd.s h', 'script'],
        ['odd.é', 'script'],
        ['trailing.', 'script'],
    ])('names the copy of %s %s', (fileName, copy) => {
        expect(copyName(fileName)).toBe(copy);
    });
});

describe('unit names', () => {
    it('match the pattern of their own script only', () => {
        const pattern = scriptUnitPattern(DIGEST);
        expect(pattern).toBe('kompas-script-0123456789abcdef-*.service');
        const [start = '', end = ''] = pattern.split('*');
        expect(scriptUnit(DIGEST, RUN_ID).startsWith(start)).toBe(true);
        expect(scriptUnit(DIGEST, RUN_ID).endsWith(end)).toBe(true);
        expect(scriptUnit('9'.repeat(64), RUN_ID).startsWith(start)).toBe(false);
        expect(ALL_SCRIPT_UNITS).toBe('kompas-script-*.service');
    });
});

describe('staleCopies', () => {
    const other = 'a'.repeat(32);
    const folders = [
        { name: RUN_ID, modified: 100 },
        { name: other, modified: 100 },
        { name: 'b'.repeat(32), modified: 141 },
        { name: 'notes', modified: 0 },
    ];

    it('keeps a young folder, one with a running unit and one Kompas did not make', () => {
        expect(staleCopies(folders, [scriptUnit(DIGEST, RUN_ID)], 200)).toEqual([other]);
    });

    it('takes a folder only once it is more than a minute old', () => {
        expect(staleCopies(folders, [], 160)).toEqual([]);
        expect(staleCopies(folders, [], 161)).toEqual([RUN_ID, other]);
    });

    it('knows a run id by its 32 hexadecimal digits', () => {
        expect(isRunId(RUN_ID)).toBe(true);
        expect(isRunId(`${RUN_ID}0`)).toBe(false);
        expect(isRunId('..')).toBe(false);
    });
});
