import { describe, expect, it } from 'vitest';

import { displayName } from '../src/lib/display-name.js';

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
