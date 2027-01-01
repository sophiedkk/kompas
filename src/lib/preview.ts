import { FILES_DESKTOP_ID } from './actions.js';
import { providerResultId } from './result-id.js';

/** The pane's width and its distance to the list, in em (docs/architecture.md section 5.9). */
const PANE_EM = 20 + 1;
// NOTE: docs/architecture.md section 5.9: the box never passes this part of the monitor.
const MONITOR_SHARE = 0.9;
// NOTE: THUMBNAIL_CREATION_DELAY_SECS in src/nautilus-thumbnails.c (Nautilus 51.2): a file
// changed this recently waits, and a time in the future does not count as recent.
const SETTLE_SECONDS = 3;

/** Whether a file may still be being written; both times are whole seconds since 1970. */
export function mayStillBeWritten(mtime: number, now: number): boolean {
    const age = now - mtime;
    return age >= 0 && age < SETTLE_SECONDS;
}

/** The URI of a `file:` result of the Files provider, or null for any other result. */
export function previewFileUri(id: string): string | null {
    const prefix = providerResultId(FILES_DESKTOP_ID, '');
    if (!id.startsWith(prefix)) return null;
    const uri = id.slice(prefix.length);
    // NOTE: schemes are case-insensitive (RFC 3986 section 3.1).
    return /^file:/i.test(uri) ? uri : null;
}

/** What a read of a file gave, already worded by the adapter; null is left out. */
export interface FileFacts {
    readonly type: string | null;
    /** Null for a folder. */
    readonly size: string | null;
    /** Null when the file has no modification time. */
    readonly modified: string | null;
    readonly folder: string | null;
}

/** The pane's details: one line each, so a screen reader reads them as one label. */
export function detailsText(facts: FileFacts): string {
    return [facts.type, facts.size, facts.modified, facts.folder]
        .filter((line) => line !== null)
        .join('\n');
}

// NOTE: docs/architecture.md section 5.10: below this width a heading stands above its rows.
const NARROW_LIST_EM = 35;

/**
 * Whether the list is too narrow for the headings' names: the box's content width in pixels,
 * in em of `emPx` each, less the pane when it is open.
 */
export function isNarrow(contentPx: number, emPx: number, paneOpen: boolean): boolean {
    return contentPx / emPx - (paneOpen ? PANE_EM : 0) < NARROW_LIST_EM;
}

/** A tile's width in em, which stylesheet.css gives the icon row too. */
export const TILE_EM = 7.75;
/** The most icons on one line, as `maxResults` of the overview's app search. */
export const MAX_TILES = 6;

// NOTE: docs/architecture.md section 5.12: as many tiles as fit the list width, 6 at most
// (`AppSearchProvider` in js/ui/appDisplay.js, tag 51.2). One shrinks rather than none show.
/** How many icons one line of the row holds, for the widths `isNarrow` takes. */
export function tilesThatFit(contentPx: number, emPx: number, paneOpen: boolean): number {
    const listEm = contentPx / emPx - (paneOpen ? PANE_EM : 0);
    // An exact multiple of a tile can come out a hair short in floating point.
    return Math.min(MAX_TILES, Math.max(1, Math.floor(listEm / TILE_EM + 1e-6)));
}

/** The box's width in em: the popup-width setting, and the pane when it is open. */
export function boxWidthEm(widthEm: number, paneOpen: boolean): number {
    return paneOpen ? widthEm + PANE_EM : widthEm;
}

/**
 * The content width in pixels the box must take instead of `wanted`, or null when `wanted`
 * fits. `inset` is the padding and border of both sides, which count towards the limit.
 */
export function limitedWidth(wanted: number, monitorWidth: number, inset: number): number | null {
    const limit = Math.floor(monitorWidth * MONITOR_SHARE) - inset;
    return wanted > limit ? limit : null;
}

export interface Size {
    readonly width: number;
    readonly height: number;
}

/** `own` made to fit within `box` in its own proportions, never enlarged, in whole pixels. */
export function fittedSize(own: Size, box: Size): Size {
    const scale = Math.min(1, box.width / own.width, box.height / own.height);
    return {
        width: Math.max(1, Math.round(own.width * scale)),
        height: Math.max(1, Math.round(own.height * scale)),
    };
}
