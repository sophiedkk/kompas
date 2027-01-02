// NOTE: docs/architecture.md section 5.10: the unit of list-rows, and the height of the
// answer row in stylesheet.css; a shell check compares the two.
const LIST_UNIT_EM = 3.75;

/** The inline styles that size the popup, from the popup-width and list-rows settings. */
export interface PopupSize {
    /** The box's width in em, so it grows with Large Text as the stylesheet's em do. */
    readonly widthEm: number;
    /** For the result list: the height of `rows` units, beyond which it scrolls. */
    readonly list: string;
    readonly rows: number;
}

/** The styles for a popup `widthEm` wide whose list is `rows` units high before it scrolls. */
export function popupSize(widthEm: number, rows: number): PopupSize {
    return {
        widthEm,
        list: `max-height: ${String(rows * LIST_UNIT_EM)}em;`,
        rows,
    };
}

/** Where the list stands on its monitor, in pixels from the top of the stage. */
export interface ListPlace {
    /** The bottom of the monitor's work area. */
    readonly bottom: number;
    /** The top edge of the popup's box. */
    readonly top: number;
    /** What the box holds besides the list: its padding, its border, the entry and any line. */
    readonly around: number;
    readonly emPx: number;
}

// NOTE: docs/architecture.md section 5.10: the popup keeps 1em free below it, and the list one
// unit on a monitor with room for nothing more. No specification governs this: our own design.
/** The pixels the list and the preview pane have below the entry. */
export function listRoom({ bottom, top, around, emPx }: ListPlace): number {
    return Math.max(Math.floor(bottom - top - around - emPx), Math.ceil(LIST_UNIT_EM * emPx));
}

/** Whether a list of `rows` units is taller than `room` pixels. */
export function passesRoom(rows: number, emPx: number, room: number): boolean {
    return rows * LIST_UNIT_EM * emPx > room;
}
