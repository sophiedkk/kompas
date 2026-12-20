// NOTE: docs/architecture.md section 9.1: the height of `.kompas-row` in stylesheet.css; a
// shell check compares the list's max-height with real rows, so the two cannot drift apart.
const ROW_HEIGHT_EM = 3.75;

/** The inline styles that size the popup, from the popup-width and list-rows settings. */
export interface PopupSize {
    /** For the box: its width in em, so it grows with Large Text as the stylesheet's em do. */
    readonly box: string;
    /** For the result list: the height of `rows` rows, beyond which it scrolls. */
    readonly list: string;
}

/** The styles for a popup `widthEm` wide whose list shows `rows` rows before it scrolls. */
export function popupSize(widthEm: number, rows: number): PopupSize {
    return {
        box: `width: ${String(widthEm)}em;`,
        list: `max-height: ${String(rows * ROW_HEIGHT_EM)}em;`,
    };
}
