// How the approval dialog shows a file (docs/architecture.md section 10.14): every character
// that can hide or reorder text stands there as its code point. The row of a script's text
// shows its format characters the same way (section 10.13).

/** A run of the text as it is, or the marks of a run of characters that are not shown. */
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
    /** True when a word mixes Latin letters with Cyrillic or Greek ones. */
    readonly mixedScripts: boolean;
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
// A word, with the marks and digits in it.
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const LATIN = /\p{Script=Latin}/u;
const LOOKS_LATIN = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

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

// NOTE: docs/architecture.md section 10.14: look-alike letters, as UTS #39 describes them.
function mixesScripts(text: string): boolean {
    return (text.match(WORD) ?? []).some((word) => LATIN.test(word) && LOOKS_LATIN.test(word));
}

function countLines(text: string): number {
    if (text === '') return 0;
    const feeds = text.split('\n').length - 1;
    return text.endsWith('\n') ? feeds : feeds + 1;
}

/** The text of a file as the dialog shows it. */
export function showText(text: string): ShownText {
    return {
        pieces: pieces(text, IN_TEXT),
        lines: countLines(text),
        rightToLeft: RIGHT_TO_LEFT.test(text),
        mixedScripts: mixesScripts(text),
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
