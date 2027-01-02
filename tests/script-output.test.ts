import { describe, expect, it } from 'vitest';

import { firstLine } from '../src/lib/script-output.js';

const line = (text: string) => firstLine(new TextEncoder().encode(text));

describe('firstLine', () => {
    it('takes the first line with content', () => {
        expect(line('\n  \n\tAdded the invented item  \nand more\n')).toBe(
            'Added the invented item',
        );
    });

    it.each(['one\r\ntwo', 'one\rtwo', 'one\ntwo'])('ends a line at every break in %j', (text) => {
        expect(line(text)).toBe('one');
    });

    it('drops what can hide or reorder text', () => {
        expect(line('a\u202Eb\u200Bc\u0007d\n')).toBe('abc d');
        expect(line('\u200B\u202E\nnext')).toBe('next');
    });

    it('keeps markup as text', () => {
        expect(line('<b>bold</b> & more')).toBe('<b>bold</b> & more');
    });

    it('cuts at 200 characters and splits no pair', () => {
        expect(line('x'.repeat(300))).toBe('x'.repeat(200));
        expect(line('\u{1F600}'.repeat(201))).toBe('\u{1F600}'.repeat(200));
    });

    it('is null for output with no content', () => {
        expect(line('')).toBeNull();
        expect(line('\n \n\t\n')).toBeNull();
    });

    it('shows bytes that are no UTF-8 as replacement characters', () => {
        expect(firstLine(new Uint8Array([0x61, 0xff, 0x62]))).toBe('a\uFFFDb');
    });
});
