// How the approval dialog shows a file (docs/architecture.md section 10.14): every character
// that can hide or reorder text stands there as its code point. The row of a script's text
// shows its format characters the same way (section 10.13).

/**
 * A run of the text. With `mark` it stands out: as the code points of characters that are not
 * shown, or as it is when a character can pass for another.
 */
export interface Piece {
    readonly text: string;
    readonly mark: boolean;
}

export interface ShownText {
    readonly pieces: readonly Piece[];
    /** The number of lines, as a line feed ends them. */
    readonly lines: number;
    /** True when a character can show in another order than it is stored. */
    readonly rightToLeft: boolean;
    /** True when a marked character can pass for plain punctuation or a space. */
    readonly lookAlikes: boolean;
    /** True when a word mixes Latin with another alphabet, or has a letter of another style. */
    readonly mixedScripts: boolean;
    /** True when the script names an encoding other than the one it is shown in. */
    readonly ownEncoding: boolean;
}

// NOTE: docs/architecture.md section 10.14: the general categories Cc, Cf, Zl and Zp (UAX #44)
// and Default_Ignorable_Code_Point (DerivedCoreProperties.txt, UCD 18.0.0).
const HIDDEN = String.raw`[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]`;
// NOTE: docs/architecture.md section 10.14: a fifth combining mark (\p{M}) and any after it
// would draw over other lines. No specification governs the four: our own design.
const EXCESS_MARKS = String.raw`(?<=\p{M}{4})\p{M}+`;
// Line feed and tab lay the text out, and hide nothing.
const IN_TEXT = new RegExp(String.raw`((?:(?![\n\t])${HIDDEN})+|${EXCESS_MARKS})`, 'u');
const IN_NAME = new RegExp(`(${HIDDEN}+|${EXCESS_MARKS})`, 'u');
// NOTE: docs/architecture.md section 10.14: punctuation, symbols and spaces outside ASCII, and
// the letters that look like a quote or a bar. Emoji pass for nothing, and the
// brackets of a code point stay unmarked, so a script can't imitate one. Our own design.
const LOOK_ALIKE =
    /((?:(?![\0-\x7F⟨⟩]|\p{Emoji_Presentation})[\p{P}\p{S}\p{Zs}\u01C0-\u01C3\u02B0-\u02FF\uA78B\uA78C])+)/u;
// A word, with the marks and digits in it.
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const LATIN = /\p{Script=Latin}/u;
// NOTE: docs/architecture.md section 10.14: text in these scripts runs on without a space, also
// beside a Latin word, and its letters look like no Latin ones.
const BESIDE_LATIN = ['Han', 'Hiragana', 'Katakana', 'Bopomofo', 'Hangul', 'Thai', 'Lao', 'Khmer']
    .concat('Myanmar', 'Latin', 'Common', 'Inherited')
    .map((script) => String.raw`\p{Script=${script}}`)
    .join('');
const OTHER_ALPHABET = new RegExp(String.raw`(?![${BESIDE_LATIN}])\p{L}`, 'u');
// The ordinal signs of Spanish, Portuguese and Italian are no letters of another style.
const OTHER_STYLE = /(?![\0-\x7F\u00AA\u00BA])[\p{L}\p{Nd}\p{Nl}]/gu;
// NOTE: PEP 263 (https://peps.python.org/pep-0263/): Python obeys this in the first two lines,
// and with `unicode_escape` or `utf-7` a comment can then hold a line break. Ruby reads one too.
const ENCODING = /^[ \t\f]*#.*?coding[:=][ \t]*([-\w.]+)/u;
const SHOWN_ENCODING = /^(?:utf-8(?:-.*)?|utf8|u8|ascii|us-ascii)$/u;

// NOTE: the @missing lines of DerivedBidiClass.txt (UCD 18.0.0) give these blocks the classes
// R and AL (UAX #9). U+FEFF is left out: it is no letter, and it is marked.
const RIGHT_TO_LEFT =
    /[\u0590-\u08FF\uFB1D-\uFDCF\uFDF0-\uFDFF\uFE70-\uFEFE\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

function codePoint(character: string): string {
    const hex = (character.codePointAt(0) ?? 0).toString(16).toUpperCase();
    return `⟨U+${hex.padStart(4, '0')}⟩`;
}

// A split at a captured run puts the runs at the odd places.
function pieces(text: string, hidden: RegExp): Piece[] {
    return text.split(hidden).flatMap((part, index) => {
        if (part === '') return [];
        const mark = index % 2 === 1;
        return [{ text: mark ? Array.from(part, codePoint).join('') : part, mark }];
    });
}

// Splits what is shown as it is once more, at the characters that can pass for others.
function withLookAlikes(shown: readonly Piece[]): Piece[] {
    return shown.flatMap((piece) => {
        if (piece.mark) return [piece];
        return piece.text
            .split(LOOK_ALIKE)
            .map((text, index) => ({ text, mark: index % 2 === 1 }))
            .filter(({ text }) => text !== '');
    });
}

// NOTE: docs/architecture.md section 10.14: look-alike letters, as UTS #39 describes them.
function mixesScripts(text: string): boolean {
    const mixed = (text.match(WORD) ?? []).some(
        (word) => LATIN.test(word) && OTHER_ALPHABET.test(word),
    );
    // NOTE: the compatibility forms of NFKC (UAX #15) give a mathematical or a full-width letter
    // the plain one it stands for.
    const styled = (character: string): boolean => /^[\w]+$/.test(character.normalize('NFKC'));
    return mixed || (text.match(OTHER_STYLE) ?? []).some(styled);
}

function namesEncoding(text: string): boolean {
    return text
        .split(/\r\n|\r|\n/u, 2)
        .map((line) => ENCODING.exec(line)?.[1]?.toLowerCase().replaceAll('_', '-'))
        .some((name) => name !== undefined && !SHOWN_ENCODING.test(name));
}

function countLines(text: string): number {
    if (text === '') return 0;
    const feeds = text.split('\n').length - 1;
    return text.endsWith('\n') ? feeds : feeds + 1;
}

/** The text of a file as the dialog shows it. */
export function showText(text: string): ShownText {
    return {
        pieces: withLookAlikes(pieces(text, IN_TEXT)),
        lines: countLines(text),
        rightToLeft: RIGHT_TO_LEFT.test(text),
        lookAlikes: LOOK_ALIKE.test(text),
        mixedScripts: mixesScripts(text),
        ownEncoding: namesEncoding(text),
    };
}

// The two joiners shape words and emoji, so the row of a script's text keeps them.
const FORMAT_IN_ROW = /(?![\u200C\u200D])\p{Cf}/gu;

/** A typed text as a row shows it: each format character but a joiner as its code point. */
export function shownTyped(text: string): string {
    return text.replace(FORMAT_IN_ROW, codePoint);
}

/** A file name on one line with its marks, isolated from the text around it. */
export function shownName(name: string): string {
    const shown = pieces(name, IN_NAME)
        .map(({ text }) => text)
        .join('');
    // NOTE: U+2068 and U+2069 isolate the name's direction (UAX #9).
    return RIGHT_TO_LEFT.test(name) ? `\u2068${shown}\u2069` : shown;
}
