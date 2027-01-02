/** The way a Ctrl+letter key moves the selection (docs/architecture.md section 5.6). */
export type LetterMove = 'up' | 'down';

// The X key codes of the keys that have N and P on a US layout.
const US_N = 57;
const US_P = 33;

const LETTER_OR_MARK = /^[\p{L}\p{M}]$/u;
const LATIN = /^\p{Script=Latin}$/u;

// NOTE: needs_secondary_layout in src/core/keybindings.c (Mutter 51.2) falls back to the US
// key codes for a layout without Latin letters; the popup judges the one key it sees.
function otherScript(typed: string): boolean {
    return LETTER_OR_MARK.test(typed) && !LATIN.test(typed);
}

/**
 * The move of Ctrl with the key at `code` that types `typed`, or null for another key. The
 * letter of the layout counts, and the US place of N and P on a layout of another script.
 */
export function letterMove(typed: string, code: number): LetterMove | null {
    const letter = typed.toLowerCase();
    const other = otherScript(typed);
    if (letter === 'n' || (other && code === US_N)) return 'down';
    if (letter === 'p' || (other && code === US_P)) return 'up';
    return null;
}
