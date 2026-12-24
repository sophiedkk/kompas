import { describe, expect, it } from 'vitest';

import { displayName, shownFolder, tildeFolder } from '../src/lib/display-name.js';

describe('displayName', () => {
    it('leaves an ordinary name alone', () => {
        expect(displayName('Invented notes é.txt')).toBe('Invented notes é.txt');
    });

    it('shows a space for each line break and control character', () => {
        expect(displayName('a\nb\rc\td\u0000e\u0085f\u2028g\u2029h')).toBe('a b c d e f g h');
    });

    it('drops the characters that change the text direction', () => {
        expect(displayName('invoice\u202Efdp.exe\u2066\u2069\u200E\u200F\u061C')).toBe(
            'invoicefdp.exe',
        );
    });

    it('keeps a zero-width joiner, which does not change direction', () => {
        expect(displayName('a\u200Db')).toBe('a\u200Db');
    });
});

describe('displayName for a file row', () => {
    it('writes a space for each line break and control character', () => {
        expect(displayName('a\nb\tc\u2028d\u0085e')).toBe('a b c d e');
    });

    it('drops the characters that change text direction', () => {
        expect(displayName('invoice\u202efdp.exe\u200f\u2066\u061c')).toBe('invoicefdp.exe');
    });
});

describe('tildeFolder', () => {
    it.each([
        ['/home/kim', '~'],
        ['/home/kim/Documents', '~/Documents'],
        ['/home/kimberly', '/home/kimberly'],
        ['/media/disk', '/media/disk'],
    ])('writes %s as %s', (folder, shown) => {
        expect(tildeFolder(folder, '/home/kim')).toBe(shown);
    });
});

describe('shownFolder', () => {
    it.each([
        ['/home/invented', '~'],
        ['/home/invented/Documents', '~/Documents'],
        ['/home/inventedly', '/home/inventedly'],
        ['/srv/data', '/srv/data'],
    ])('shows %s as %s, isolated', (folder, shown) => {
        expect(shownFolder(folder, '/home/invented')).toBe(`\u2068${shown}\u2069`);
    });

    it('cleans the folder before it isolates it', () => {
        expect(shownFolder('/a\n\u202Eb', '/home/invented')).toBe('\u2068/a b\u2069');
    });
});
