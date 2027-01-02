import type { ResultMeta } from './providers.js';

// NOTE: docs/architecture.md section 10.6 lists these shapes. No specification governs them:
// our own design.

// A date in digits, year first or last, with the same separator twice.
const DATE =
    /(?<![\d.,/-])(?:\d{4}([-/.])\d{1,2}\1\d{1,2}|\d{1,2}([-/.])\d{1,2}\2(?:\d{4}|\d{2}))(?![\d/-]|[.,]\d)/u;
// A number group that starts with 0 and has a hyphen, such as a phone number.
const ZERO_HYPHEN = /(?<![\d.,])0\d*-\d/u;
// NOTE: a hyphen that joins a digit to a word names something, as in "7-zip", and subtracts
// nothing. No specification governs this: our own design.
const HYPHENATED_NAME = /(\d)-(?=\p{L}{2})/gu;
const OPERATOR = /[\d)\]}%!⁰¹²³⁴-⁹] ?[-+−*×/÷^]/u;
const FUNCTION = /\d!|√|\p{L}{2,}\(/u;

// NOTE: docs/architecture.md section 10.6: the shapes take quadratic time on a long run of
// letters, and a calculation is short. No specification governs this: our own design.
const LONGEST_QUESTION = 256;

const NUMBER = String.raw`(?:\d+(?:[.,]\d+)*|[.,]\d+)`;
const UNIT = String.raw`[\p{L}°µ\p{Sc}][\p{L}\p{M}\p{N}°µ\p{Sc}/^·]*`;
const CONVERSION = new RegExp(String.raw`^[-+−]?${NUMBER} ?${UNIT} \p{L}{2,} ${UNIT}$`, 'u');

function collapse(query: string): string {
    return query.trim().replace(/\s+/gu, ' ');
}

// A percentage, then one of the words for "of", then the number it is taken of.
function percentage(ofWords: readonly string[]): RegExp {
    const words = ofWords.map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
    return new RegExp(String.raw`(\d ?%) ?(?:${words.join('|')}) ?(?=[\d(])`, 'giu');
}

/**
 * True when the query looks like a calculation or a conversion, so its answer may go above the
 * apps. `ofWords` are the words of "15% of 80": the English one and the translated one.
 */
export function asksForAnswer(query: string, ofWords: readonly string[]): boolean {
    if (query.length > LONGEST_QUESTION) return false;
    const text = collapse(query);
    // NOTE: docs/architecture.md sections 10.7 and 10.9: text behind `!` or `;` asks no provider.
    if (/^[!;]/u.test(text) || DATE.test(text) || ZERO_HYPHEN.test(text)) return false;
    return (
        OPERATOR.test(text.replace(HYPHENATED_NAME, '$1 ')) ||
        FUNCTION.test(text) ||
        CONVERSION.test(text) ||
        text.search(percentage(ofWords)) !== -1
    );
}

/** The text Calculator gets: it knows no "15% of 80", so that goes as "15%*80". */
export function calculatorText(query: string, ofWords: readonly string[]): string {
    return collapse(query).replace(percentage(ofWords), '$1*');
}

// NOTE: get_result_metas in search-provider/search-provider.vala (gnome-calculator tag 51.1)
// gives this id prefix to "Open in Calculator", and clipboardText to the answer alone.
const OPEN_PREFIX = 'open-in-calculator-';

/** The metas of Calculator's reply that make the answer row. */
export interface CalculatorAnswer<T extends ResultMeta> {
    readonly answer: T;
    readonly clipboardText: string;
    readonly open: T | null;
}

/** Picks the answer and "Open in Calculator" from the metas, or null without an answer. */
export function pickAnswer<T extends ResultMeta>(metas: readonly T[]): CalculatorAnswer<T> | null {
    const open = metas.find((meta) => meta.id.startsWith(OPEN_PREFIX)) ?? null;
    for (const answer of metas) {
        const { clipboardText } = answer;
        if (answer !== open && clipboardText !== null && clipboardText !== '')
            return { answer, clipboardText, open };
    }
    return null;
}
