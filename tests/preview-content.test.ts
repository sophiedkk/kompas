import { describe, expect, it } from 'vitest';

import {
    FOLDER_ENTRIES,
    folderContents,
    SNIPPET_BYTES,
    shownTitles,
    textSnippet,
} from '../src/lib/preview-content.js';

const bytes = (text: string) => new TextEncoder().encode(text);

// Text of `SNIPPET_BYTES` bytes that ends with the first `kept` bytes of `character`.
function cut(character: string, kept: number): Uint8Array {
    const part = bytes(character).subarray(0, kept);
    return new Uint8Array([...bytes('a'.repeat(SNIPPET_BYTES - kept)), ...part]);
}

describe('textSnippet', () => {
    it('keeps the lines of a text, with any line end', () => {
        expect(textSnippet(bytes('one\r\ntwo\rthree\n\nfour\n'))).toBe('one\ntwo\nthree\n\nfour');
    });

    it('gives at most 16 lines', () => {
        const lines = Array.from({ length: 20 }, (_, at) => `line ${String(at)}`);
        expect(textSnippet(bytes(lines.join('\n')))).toBe(lines.slice(0, 16).join('\n'));
    });

    it('gives nothing for a NUL byte', () => {
        expect(textSnippet(bytes('one\0two'))).toBeNull();
    });

    it('gives nothing for bytes that are not UTF-8', () => {
        expect(textSnippet(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a]))).toBeNull();
    });

    it('gives nothing for a short file that ends inside a character', () => {
        expect(textSnippet(new Uint8Array([0x61, 0xc3]))).toBeNull();
    });

    it.each(['', '   \n\t\n', '\u200b\u0007'])('gives nothing for %j', (text) => {
        expect(textSnippet(bytes(text))).toBeNull();
    });

    it('gives nothing when the first lines are blank', () => {
        expect(textSnippet(bytes(`${'\n'.repeat(16)}late`))).toBeNull();
    });

    it.each([
        ['é', 1],
        ['€', 1],
        ['€', 2],
        ['🧭', 1],
        ['🧭', 3],
    ])('drops %s cut after %i bytes by the read limit', (character, kept) => {
        expect(textSnippet(cut(character, kept))).toBe('a'.repeat(SNIPPET_BYTES - kept));
    });

    it('keeps a character that ends at the read limit', () => {
        const whole = `${'a'.repeat(SNIPPET_BYTES - 3)}€`;
        expect(textSnippet(bytes(whole))).toBe(whole);
    });
});

const file = (name: string) => ({ name, hidden: false, folder: false });
const folder = (name: string) => ({ name, hidden: false, folder: true });

describe('folderContents', () => {
    it('counts and names what is not hidden, folders first, each group in order', () => {
        const entries = [
            file('beta'),
            folder('zeta'),
            file('Alpha'),
            { name: '.secret', hidden: true, folder: true },
            folder('gamma'),
        ];
        expect(folderContents(entries)).toEqual({
            count: 4,
            names: ['gamma', 'zeta', 'Alpha', 'beta'],
        });
    });

    it('gives eight names', () => {
        const entries = Array.from({ length: 12 }, (_, at) => file(`file ${String(at + 10)}`));
        const contents = folderContents(entries);
        expect(contents.count).toBe(12);
        expect(contents.names).toEqual(entries.slice(0, 8).map((entry) => entry.name));
    });

    it('counts exactly the limit', () => {
        const entries = Array.from({ length: FOLDER_ENTRIES }, () => file('a'));
        expect(folderContents(entries).count).toBe(FOLDER_ENTRIES);
    });

    it('gives no count past the limit, and names only from within it', () => {
        const entries = Array.from({ length: FOLDER_ENTRIES }, () => file('b'));
        const contents = folderContents([...entries, folder('a')]);
        expect(contents.count).toBeNull();
        expect(contents.names[0]).toBe('b');
    });

    it('cleans the names', () => {
        expect(folderContents([file('a\nb\u202e')]).names).toEqual(['a b']);
    });
});

describe('shownTitles', () => {
    it('gives the first eight titles, cleaned', () => {
        const titles = ['one\ntwo', ...Array.from({ length: 9 }, (_, at) => String(at))];
        expect(shownTitles(titles)).toEqual(['one two', '0', '1', '2', '3', '4', '5', '6']);
    });
});
