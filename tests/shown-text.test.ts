import { describe, expect, it } from 'vitest';

import { shownName, showText, shownTyped } from '../src/lib/shown-text.js';

// The text as the dialog puts it together.
function plain(text: string): string {
    return showText(text)
        .pieces.map((piece) => piece.text)
        .join('');
}

describe('showText marks what can hide or reorder text', () => {
    // [kind, code point]
    const hidden: [string, number][] = [
        ['null', 0x00],
        ['bell', 0x07],
        ['backspace', 0x08],
        ['vertical tab', 0x0b],
        ['form feed', 0x0c],
        ['carriage return', 0x0d],
        ['escape', 0x1b],
        ['delete', 0x7f],
        ['next line, a C1 control', 0x85],
        ['control sequence introducer', 0x9b],
        ['soft hyphen', 0xad],
        ['combining grapheme joiner', 0x34f],
        ['Arabic number sign', 0x600],
        ['Arabic letter mark', 0x61c],
        ['Hangul choseong filler', 0x115f],
        ['Khmer inherent vowel', 0x17b4],
        ['Mongolian variation selector', 0x180b],
        ['Mongolian vowel separator', 0x180e],
        ['zero width space', 0x200b],
        ['zero width non-joiner', 0x200c],
        ['zero width joiner', 0x200d],
        ['left-to-right mark', 0x200e],
        ['right-to-left mark', 0x200f],
        ['line separator', 0x2028],
        ['paragraph separator', 0x2029],
        ['left-to-right embedding', 0x202a],
        ['right-to-left embedding', 0x202b],
        ['pop directional formatting', 0x202c],
        ['left-to-right override', 0x202d],
        ['right-to-left override', 0x202e],
        ['word joiner', 0x2060],
        ['invisible times', 0x2062],
        ['an unassigned ignorable', 0x2065],
        ['left-to-right isolate', 0x2066],
        ['right-to-left isolate', 0x2067],
        ['first strong isolate', 0x2068],
        ['pop directional isolate', 0x2069],
        ['deprecated format character', 0x206a],
        ['Hangul filler', 0x3164],
        ['variation selector', 0xfe0f],
        ['byte order mark', 0xfeff],
        ['halfwidth Hangul filler', 0xffa0],
        ['interlinear annotation anchor', 0xfff9],
        ['Egyptian joiner', 0x13430],
        ['musical beam', 0x1d173],
        ['language tag', 0xe0001],
        ['tag letter', 0xe0061],
        ['supplementary variation selector', 0xe0100],
    ];

    it.each(hidden)('%s', (_kind, code) => {
        const mark = `⟨U+${code.toString(16).toUpperCase().padStart(4, '0')}⟩`;
        const shown = showText(`a${String.fromCodePoint(code)}b`);
        expect(shown.pieces).toEqual([
            { text: 'a', mark: false },
            { text: mark, mark: true },
            { text: 'b', mark: false },
        ]);
    });

    it('puts a run of them in one piece', () => {
        expect(showText('\u202E\u200Bx').pieces).toEqual([
            { text: '⟨U+202E⟩⟨U+200B⟩', mark: true },
            { text: 'x', mark: false },
        ]);
    });

    it('marks the carriage return and keeps the line feed', () => {
        expect(plain('a\r\nb')).toBe('a⟨U+000D⟩\nb');
    });

    it.each([
        ['line feeds', 'a\n\nb\n'],
        ['tabs', '\tif x; then\n'],
        ['letters with accents', 'echo "Zoë café"\n'],
        ['a combining accent', 'e\u0301'],
        ['CJK and emoji', '漢字 🎉'],
        ['text that looks like a mark', '⟨U+202E⟩'],
    ])('leaves %s as it is', (_kind, text) => {
        expect(showText(text).pieces).toEqual([{ text, mark: false }]);
    });

    it.each([
        ['a full-width number sign', '＃'],
        ['a small number sign', '﹟'],
        ['a curly quote', '’'],
        ['an apostrophe letter', 'ʼ'],
        ['a saltillo', 'ꞌ'],
        ['a prime', '′'],
        ['an ornamental quote', '❜'],
        ['a full-width bar', '｜'],
        ['a no-break space', '\u00A0'],
        ['an ideographic space', '\u3000'],
        ['a blank Braille cell', '\u2800'],
        ['a dash', '–'],
    ])('marks %s and leaves it as it is', (_kind, character) => {
        const shown = showText(`a ${character}b`);
        expect(shown.pieces).toEqual([
            { text: 'a ', mark: false },
            { text: character, mark: true },
            { text: 'b', mark: false },
        ]);
        expect(shown.lookAlikes).toBe(true);
    });

    it('marks no ASCII', () => {
        const ascii = String.fromCodePoint(...Array.from({ length: 95 }, (_, n) => n + 32));
        expect(showText(ascii).pieces).toEqual([{ text: ascii, mark: false }]);
        expect(showText(`${ascii}é漢🎉`).lookAlikes).toBe(false);
    });

    it('drops nothing of a long line', () => {
        const text = `#!/bin/sh\n${'x'.repeat(60_000)}\u202E; rm\n`;
        expect(plain(text)).toBe(text.replace('\u202E', '⟨U+202E⟩'));
    });

    it('keeps thousands of blank lines', () => {
        const text = `#!/bin/sh\n${'\n'.repeat(5000)}rm\n`;
        expect(showText(text).lines).toBe(5002);
        expect(plain(text)).toBe(text);
    });
});

describe('showText counts lines by line feeds', () => {
    it.each([
        ['', 0],
        ['a', 1],
        ['a\n', 1],
        ['a\nb', 2],
        ['a\nb\n', 2],
        ['\n\n', 2],
        ['a\rb', 1],
        ['a\u2028b\u2029c\u0085d', 1],
    ])('%j has %i', (text, lines) => {
        expect(showText(text).lines).toBe(lines);
    });
});

describe('showText warns of right-to-left letters', () => {
    it.each([
        ['Hebrew', '\u05D0'],
        ['Arabic', '\u0627'],
        ['Syriac', '\u0710'],
        ['Thaana', '\u0780'],
        ['NKo', '\u07CA'],
        ['Arabic extended', '\u08A0'],
        ['a Hebrew presentation form', '\uFB1D'],
        ['an Arabic presentation form', '\uFE8D'],
        ['Phoenician', '\u{10900}'],
        ['Adlam', '\u{1E900}'],
    ])('%s', (_kind, letter) => {
        expect(showText(`echo ${letter}\n`).rightToLeft).toBe(true);
    });

    it.each([
        ['Latin', 'echo hello'],
        ['Greek and CJK', 'αβγ 漢'],
        ['a byte order mark', '\uFEFF'],
        ['a right-to-left override, which is marked', '\u202E'],
    ])('not for %s', (_kind, text) => {
        expect(showText(text).rightToLeft).toBe(false);
    });
});

describe('shownName', () => {
    it.each([
        ['backup.sh', 'backup.sh'],
        ['two\nlines', 'two⟨U+000A⟩lines'],
        ['a\tb', 'a⟨U+0009⟩b'],
        ['invoice\u202Efdp.sh', 'invoice⟨U+202E⟩fdp.sh'],
        ['same\u200B.sh', 'same⟨U+200B⟩.sh'],
        ['<b>&', '<b>&'],
    ])('shows %j on one line', (name, shown) => {
        expect(shownName(name)).toBe(shown);
    });

    it('isolates a name with right-to-left letters', () => {
        expect(shownName('\u05D0.sh')).toBe('\u2068\u05D0.sh\u2069');
    });
});

describe('showText shows the fifth and later combining mark of a run', () => {
    const marks = (count: number): string => '\u0301'.repeat(count);

    it('keeps four', () => {
        expect(showText(`a${marks(4)}b`).pieces).toEqual([{ text: `a${marks(4)}b`, mark: false }]);
    });

    it('shows the rest as code points', () => {
        expect(showText(`a${marks(6)}b`).pieces).toEqual([
            { text: `a${marks(4)}`, mark: false },
            { text: '⟨U+0301⟩⟨U+0301⟩', mark: true },
            { text: 'b', mark: false },
        ]);
    });

    it('counts spacing and enclosing marks with the others, and each run anew', () => {
        expect(plain('a\u0301\u0903\u20DD\u0300\u0302 e\u0301')).toBe(
            'a\u0301\u0903\u20DD\u0300⟨U+0302⟩ e\u0301',
        );
    });

    it('shows them in a file name too', () => {
        expect(shownName(`a${marks(5)}.sh`)).toBe(`a${marks(4)}⟨U+0301⟩.sh`);
    });

    it.each([
        ['Vietnamese, composed', 'Tiếng Việt: Đường dẫn đã được lưu'],
        ['Vietnamese, decomposed', 'Tiếng Việt: Đường dẫn đã được lưu'.normalize('NFD')],
        ['Hebrew with points and accents', 'בְּרֵאשִׁ֖ית בָּרָ֣א אֱלֹהִ֑ים'],
        ['Arabic with vowel marks', 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ'],
        ['Devanagari', 'हिन्दी में स्क्रिप्ट चलाएँ, क्षत्रियों'],
        ['Thai', 'ภาษาไทย น้ำ ผู้ใหญ่ เสื้อ ที่'],
    ])('leaves %s as it is', (_kind, text) => {
        expect(showText(text).pieces).toEqual([{ text, mark: false }]);
    });
});

describe('showText warns of a word with letters of another alphabet or style', () => {
    it.each([
        ['a Cyrillic a in a Latin word', 'echo p\u0430ypal'],
        ['a Greek omicron', 'g\u03BFogle.com'],
        ['a Latin letter in a Cyrillic word', 'при\u0076ет'],
        ['a digit between them', 'a1\u0431'],
        ['an accent between them', 'a\u0301\u0431'],
        ['a Cherokee letter', '\uABAFp'],
        ['an Armenian letter', '\u0570ead'],
        ['a mathematical letter', '\u{1D68C}p'],
        ['a full-width letter', '\uFF52\uFF4D'],
    ])('%s', (_kind, text) => {
        expect(showText(text).mixedScripts).toBe(true);
    });

    it.each([
        ['Latin', 'echo Zoë'],
        ['Cyrillic and Latin words', 'echo "привет world"'],
        ['Greek alone', 'αβγ'],
        ['the micro sign', '5 \u00B5s'],
        ['a path or an option', 'log/журнал --name=журнал log_журнал'],
        ['Latin beside CJK', 'abc漢字'],
        ['Japanese around a Latin word', '# Pythonのスクリプトを実行する'],
        ['Korean and Thai after a Latin word', 'Git을 ใช้Gitได้'],
        ['ordinal signs and powers', '1º 2ª 10 m²'],
        ['German and Dutch', 'Größe, coördinatie, één'],
    ])('not for %s', (_kind, text) => {
        expect(showText(text).mixedScripts).toBe(false);
    });
});

describe('showText warns of a script that names its encoding', () => {
    it.each([
        ['unicode_escape', '#!/usr/bin/env python3\n# coding: unicode_escape\n# \\u000aprint()'],
        ['utf-7', '# -*- coding: utf-7 -*-\n'],
        ['raw_unicode_escape', '#!x\r# vim: set fileencoding=raw_unicode_escape :'],
        ['an old one', '# coding=latin-1\n'],
    ])('%s', (_kind, text) => {
        expect(showText(text).ownEncoding).toBe(true);
    });

    it.each([
        ['UTF-8', '#!/usr/bin/env python3\n# -*- coding: UTF-8 -*-\n'],
        ['utf_8', '# coding: utf_8\n'],
        ['utf8', '# vim: set fileencoding=utf8 :\n'],
        ['ASCII', '# coding: us-ascii\n'],
        ['the third line', '#!x\n\n# coding: utf-7\n'],
        ['code', 'encoding=utf-7\n'],
        ['a comment about coding', '# coding style: see the wiki\n'],
    ])('not for %s', (_kind, text) => {
        expect(showText(text).ownEncoding).toBe(false);
    });
});

describe('shownTyped', () => {
    it.each([
        ['a zero width space', 'a\u200Bb', 'a⟨U+200B⟩b'],
        ['a soft hyphen', 'a\u00ADb', 'a⟨U+00AD⟩b'],
        ['a byte order mark and a word joiner', '\uFEFF\u2060', '⟨U+FEFF⟩⟨U+2060⟩'],
        ['a tag letter', '\u{E0061}', '⟨U+E0061⟩'],
    ])('shows %s', (_kind, text, shown) => {
        expect(shownTyped(text)).toBe(shown);
    });

    it.each([
        ['the two joiners', 'می\u200Cخواهم 👩\u200D🚀'],
        ['plain text', 'echo "Zoë" $HOME'],
    ])('keeps %s', (_kind, text) => {
        expect(shownTyped(text)).toBe(text);
    });
});
