import { fold } from './match.js';
import { checkSnippet, firstLine } from './snippets.js';

// The rules of the clipboard view (docs/architecture.md section 10.12).

/** What a search looks at: a text's folded start, or nothing for an image. */
export interface Searchable {
    readonly kind: 'text' | 'image';
    readonly search: string;
}

/** The words of a query, folded, in the order typed. */
export function searchWords(query: string): string[] {
    return fold(query)
        .split(/\s+/u)
        .filter((word) => word !== '');
}

/**
 * True when `item` matches every word: a text holds it, and an image has it in one of
 * `imageWords`, which are folded.
 */
export function matchesWords(
    item: Searchable,
    words: readonly string[],
    imageWords: readonly string[],
): boolean {
    if (item.kind === 'text') return words.every((word) => item.search.includes(word));
    return words.every((word) => imageWords.some((name) => name.includes(word)));
}

// NOTE: GVariant strings hold no NUL (https://docs.gtk.org/glib/gvariant-format-strings.html),
// so such a text cannot go into the snippets setting whole.
/** True for a text a snippet can hold (section 10.9). */
export function canSaveAsSnippet(text: string): boolean {
    const problems = checkSnippet({ id: 'new', name: 'new', text }, []);
    return problems.text === null && !text.includes('\0');
}

/** The name of a snippet saved from `text`: its first line with content, else `fallback`. */
export function snippetName(text: string, fallback: string): string {
    return firstLine(text) || fallback;
}
