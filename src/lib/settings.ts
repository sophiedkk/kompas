// NOTE: docs/architecture.md section 9.1: the schema and the code use one constant for each
// key name, because a keybinding key missing from the schema aborts the shell.
/** The keybinding key and the binding name that open Kompas. */
export const TOGGLE_KEY = 'kompas-toggle';
/** The most apps and windows the popup lists (docs/architecture.md section 8.1). */
export const MAX_RESULTS_KEY = 'max-results';
/** The size of the popup as a factor of the shell's font size (section 5.2). */
export const POPUP_SCALE_KEY = 'popup-scale';

/**
 * The inline style that scales the popup box. Every size in `stylesheet.css` is in em, so one
 * font size scales the box, the entry, the rows and the icons (docs/architecture.md section 5.2).
 */
export function popupScaleStyle(scale: number): string {
    // GSettings refuses a value outside the schema range, so only a non-number needs a fallback.
    return `font-size: ${String(Number.isFinite(scale) && scale > 0 ? scale : 1)}em;`;
}
