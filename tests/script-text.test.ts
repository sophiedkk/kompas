import { describe, expect, it } from 'vitest';

import { TEXT_BYTES, typedText } from '../src/lib/script-text.js';

describe('typedText', () => {
    it.each([
        ['a variable', '${HOME} $PATH'],
        ['a systemd specifier', '%h %% %n'],
        ['quotes and a command', `'a' "b" ;x`],
        ['a leading dash', '-x'],
        ['what looks like an option', '--property=ExecStartPost=/usr/bin/true'],
        ['spaces alone', '   '],
        ['an emoji sequence', '👩‍🌾'],
        ['nothing', ''],
    ])('keeps %s as it is typed', (_case, text) => {
        expect(typedText(text)).toEqual({ text, tooLong: false });
    });

    it.each([
        ['a line feed', 'a\nb'],
        ['a Windows line break', 'a\r\nb'],
        ['a carriage return', 'a\rb'],
        ['a line separator', 'a\u2028b'],
        ['a paragraph separator', 'a\u2029b'],
        ['a next line', 'a\u0085b'],
        ['a tab', 'a\tb'],
        ['an escape', 'a\u001bb'],
    ])('makes %s one space', (_case, typed) => {
        expect(typedText(typed).text).toBe('a b');
    });

    it('drops the marks that change the direction', () => {
        expect(typedText('a\u202eb\u200fc\u2066d\u061c').text).toBe('abcd');
    });

    it.each([
        ['4,096 ASCII characters', 'x'.repeat(TEXT_BYTES), false],
        ['4,097 ASCII characters', 'x'.repeat(TEXT_BYTES + 1), true],
        ['1,024 characters of four bytes', '🌱'.repeat(1024), false],
        ['1,025 characters of four bytes', '🌱'.repeat(1025), true],
        ['4,095 bytes and one of two', `${'x'.repeat(TEXT_BYTES - 1)}é`, true],
        // A paste the entry cut, whose line breaks would else make it short enough.
        ['4,097 characters with line breaks', `${'x\r\n'.repeat(1365)}xx`, true],
    ])('counts %s in UTF-8', (_case, typed, tooLong) => {
        expect(typedText(typed).tooLong).toBe(tooLong);
    });
});
