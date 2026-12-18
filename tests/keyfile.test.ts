import { describe, expect, it } from 'vitest';

import { parseKeyFile, readBoolean, readString } from '../src/lib/keyfile.js';

function file(text: string) {
    const parsed = parseKeyFile(text);
    if (parsed === null) throw new Error('the key file did not parse');
    return parsed;
}

describe('parseKeyFile', () => {
    it('reads groups and keys, dropping spaces around the equals sign', () => {
        const parsed = file('[Group]\nKey = value\n');
        expect(parsed.get('Group')?.get('Key')).toBe('value');
    });

    it('skips comments and blank lines', () => {
        const parsed = file('# a comment\n\n[Group]\n  # indented comment\nKey=value\n');
        expect([...(parsed.get('Group')?.keys() ?? [])]).toEqual(['Key']);
    });

    it('accepts CRLF line ends', () => {
        expect(file('[Group]\r\nKey=value\r\n').get('Group')?.get('Key')).toBe('value');
    });

    it('merges a repeated group and lets the last value win', () => {
        const parsed = file('[Group]\nKey=one\n[Other]\nA=1\n[Group]\nKey=two\n');
        expect(parsed.get('Group')?.get('Key')).toBe('two');
    });

    it('accepts a key with a locale', () => {
        expect(
            file('[Group]\nName[nl_NL.UTF-8@euro]=Naam\n')
                .get('Group')
                ?.get('Name[nl_NL.UTF-8@euro]'),
        ).toBe('Naam');
    });

    it('refuses a key before the first group', () => {
        expect(parseKeyFile('Key=value\n[Group]\n')).toBeNull();
    });

    it('refuses a line without an equals sign', () => {
        expect(parseKeyFile('[Group]\njust text\n')).toBeNull();
    });

    it('refuses a malformed group header', () => {
        expect(parseKeyFile('[Group\nKey=value\n')).toBeNull();
    });
});

describe('readString', () => {
    it('resolves escapes', () => {
        expect(readString(file('[G]\nK=a\\sb\\tc\\\\d\n'), 'G', 'K')).toBe('a b\tc\\d');
    });

    it('returns null for an unknown escape', () => {
        expect(readString(file('[G]\nK=a\\qb\n'), 'G', 'K')).toBeNull();
    });

    it('returns null for a missing key or group', () => {
        expect(readString(file('[G]\nK=v\n'), 'G', 'Other')).toBeNull();
        expect(readString(file('[G]\nK=v\n'), 'Other', 'K')).toBeNull();
    });
});

describe('readBoolean', () => {
    it('reads true, false, 1 and 0', () => {
        const parsed = file('[G]\nA=true\nB=false\nC=1\nD=0 \n');
        expect(['A', 'B', 'C', 'D'].map((key) => readBoolean(parsed, 'G', key))).toEqual([
            true,
            false,
            true,
            false,
        ]);
    });

    it('returns null for another value or a missing key', () => {
        const parsed = file('[G]\nA=yes\n');
        expect(readBoolean(parsed, 'G', 'A')).toBeNull();
        expect(readBoolean(parsed, 'G', 'B')).toBeNull();
    });
});
