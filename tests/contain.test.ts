import { describe, expect, it } from 'vitest';

import { contained, describeThrown, loggableId } from '../src/lib/contain.js';

function errorWithStack(stack: string): Error {
    const error = new TypeError('typed kompas query');
    error.stack = stack;
    return error;
}

describe('describeThrown', () => {
    it('names the error and its top frame by file name', () => {
        const error = errorWithStack(
            'search@file:///invented/extensions/kompas/sources/apps.js:72:5\nouter@file:///invented/popup.js:3:1\n',
        );
        expect(describeThrown(error)).toBe('TypeError at search@apps.js:72:5');
    });

    it('keeps an anonymous frame', () => {
        expect(describeThrown(errorWithStack('@file:///invented/combined.js:9:2\n'))).toBe(
            'TypeError at @combined.js:9:2',
        );
    });

    it('leaves out the message', () => {
        const error = errorWithStack('search@file:///invented/apps.js:1:1\n');
        expect(describeThrown(error)).not.toContain('typed kompas query');
    });

    it('skips a first stack line that holds the message', () => {
        const error = errorWithStack(
            'TypeError: typed kompas query\nsearch@file:///invented/apps.js:5:7\n',
        );
        expect(describeThrown(error)).toBe('TypeError at search@apps.js:5:7');
    });

    it('skips a frame-shaped line that holds the message', () => {
        const error = errorWithStack(
            'typed kompas query@x:1:1\nsearch@file:///invented/apps.js:5:7\n',
        );
        expect(describeThrown(error)).toBe('TypeError at search@apps.js:5:7');
    });

    it('names only the error when no line is a frame', () => {
        expect(describeThrown(errorWithStack('    at search (/invented/apps.js:5:7)\n'))).toBe(
            'TypeError',
        );
    });

    it('names only the error when the stack is empty', () => {
        expect(describeThrown(errorWithStack(''))).toBe('TypeError');
    });

    it('describes a thrown string by its type and not its text', () => {
        expect(describeThrown('typed kompas query')).toBe('thrown string');
    });

    it('describes a thrown null', () => {
        expect(describeThrown(null)).toBe('thrown object');
    });

    it('reads the stack of an object that is not an Error', () => {
        expect(describeThrown({ stack: 'call@resource:///invented/ui/main.js:4:2\n' })).toBe(
            'thrown object at call@main.js:4:2',
        );
    });
});

describe('contained', () => {
    it('returns the value and reports nothing when the call succeeds', () => {
        const reports: string[] = [];
        expect(
            contained(
                'apps search',
                () => [1, 2],
                [],
                (line) => reports.push(line),
            ),
        ).toEqual([1, 2]);
        expect(reports).toEqual([]);
    });

    it('returns the fallback and reports the label when the call throws', () => {
        const reports: string[] = [];
        const result = contained(
            'windows search',
            (): number[] => {
                throw errorWithStack('search@file:///invented/windows.js:8:3\n');
            },
            [],
            (line) => reports.push(line),
        );
        expect(result).toEqual([]);
        expect(reports).toEqual(['windows search failed: TypeError at search@windows.js:8:3']);
    });

    it('keeps the thrown message out of the report', () => {
        const reports: string[] = [];
        contained(
            'apps search',
            () => {
                throw new Error('typed kompas query');
            },
            undefined,
            (line) => reports.push(line),
        );
        expect(reports).toHaveLength(1);
        expect(reports[0]).not.toContain('typed kompas query');
    });
});

describe('loggableId', () => {
    it('keeps an app id', () => {
        expect(loggableId('org.invented.Notes.desktop')).toBe('org.invented.Notes.desktop');
    });

    it('keeps a window id', () => {
        expect(loggableId('window:42')).toBe('window:42');
    });

    it('drops the provider result id, which can hold the typed terms', () => {
        expect(loggableId('provider:org.invented.Calc.desktop:12+30')).toBe(
            'provider:org.invented.Calc.desktop',
        );
    });

    it('keeps a provider id without a result part', () => {
        expect(loggableId('provider:org.invented.Calc.desktop')).toBe(
            'provider:org.invented.Calc.desktop',
        );
    });
});
