// NOTE: docs/architecture.md section 5.10: the unit of list-rows, and the height of the
// answer row in stylesheet.css; a shell check compares the two.
const LIST_UNIT_EM = 3.75;

/** The inline styles that size the popup, from the popup-width and list-rows settings. */
export interface PopupSize {
    /** The box's width in em, so it grows with Large Text as the stylesheet's em do. */
    readonly widthEm: number;
    /** For the result list: the height of `rows` units, beyond which it scrolls. */
    readonly list: string;
}

/** The styles for a popup `widthEm` wide whose list is `rows` units high before it scrolls. */
export function popupSize(widthEm: number, rows: number): PopupSize {
    return {
        widthEm,
        list: `max-height: ${String(rows * LIST_UNIT_EM)}em;`,
    };
}
