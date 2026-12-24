import { FILES_DESKTOP_ID } from './actions.js';
import { displayName } from './display-name.js';
import { providerResultId } from './result-id.js';

/** The pane's width and its distance to the list, in em (docs/architecture.md section 5.9). */
const PANE_EM = 20 + 1;
// NOTE: docs/architecture.md section 5.9: the box never passes this part of the monitor.
const MONITOR_SHARE = 0.9;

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

/** `folder` with the home folder as `~`, cleaned and isolated (section 6.5). */
export function shownFolder(folder: string, home: string): string {
    const short =
        folder === home || folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder;
    // NOTE: U+2068 and U+2069 isolate the path's direction from the text around it (UAX #9).
    return `\u2068${displayName(short)}\u2069`;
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
