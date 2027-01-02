import { FILES_DESKTOP_ID } from './actions.js';
import { providerResultId } from './result-id.js';

// The pane's width and its distance to the list, in em (docs/architecture.md section 5.9).
const PANE_EM = 20;
const GAP_EM = 1;
// The list keeps its first width, room for a few letters of a name, until the pane has its least.
const LIST_FIRST_EM = 14;
const PANE_LEAST_EM = 6;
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

/** The widths of the list and of the open pane, in em. */
export interface Columns {
    readonly listEm: number;
    readonly paneEm: number;
}

// NOTE: docs/architecture.md section 5.9: the list gives way first, and below 14em the pane.
/** Shares out `contentEm`, the width of the box's content. */
export function columns(contentEm: number, paneOpen: boolean): Columns {
    if (!paneOpen) return { listEm: contentEm, paneEm: PANE_EM };
    const beside = contentEm - GAP_EM - LIST_FIRST_EM;
    const paneEm = Math.min(PANE_EM, Math.max(PANE_LEAST_EM, beside));
    return { listEm: contentEm - GAP_EM - paneEm, paneEm };
}

/** Whether a list of this width is too narrow for the headings' names. */
export function isNarrow(listEm: number): boolean {
    return listEm < NARROW_LIST_EM;
}

/** A tile's width in em, which stylesheet.css gives the icon row too. */
export const TILE_EM = 7.75;
/** The most icons on one line, as `maxResults` of the overview's app search. */
export const MAX_TILES = 6;

// NOTE: docs/architecture.md section 5.12: as many tiles as fit the list width, 6 at most
// (`AppSearchProvider` in js/ui/appDisplay.js, tag 51.2). One shrinks rather than none show.
/** How many icons one line of the row holds in a list of this width. */
export function tilesThatFit(listEm: number): number {
    // An exact multiple of a tile can come out a hair short in floating point.
    return Math.min(MAX_TILES, Math.max(1, Math.floor(listEm / TILE_EM + 1e-6)));
}

/** The box's width in em: the popup-width setting, and the pane when it is open. */
export function boxWidthEm(widthEm: number, paneOpen: boolean): number {
    return paneOpen ? widthEm + GAP_EM + PANE_EM : widthEm;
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
