import type GLib from 'gi://GLib';
import St from 'gi://St';

import { IMAGE_TYPE } from './lib/clipboard-history.js';

/** A text, or the bytes of a PNG. */
export type ClipboardContent = string | GLib.Bytes;

export interface WriteOptions {
    /** True for a snippet or a history item, which the clipboard history does not record. */
    readonly unrecorded?: boolean;
}

let writingUnrecorded = false;

/** True while `setClipboard` writes what the clipboard history does not record. */
export function isUnrecordedWrite(): boolean {
    return writingUnrecorded;
}

// NOTE: docs/architecture.md section 10.11: this is the one module that writes the clipboard.
// st_clipboard_set_content (src/st/st-clipboard.c, GNOME Shell 51.2) sets the selection's owner
// before it returns, so `owner-changed` runs while the mark is set.
/** Puts `content` on the clipboard. Only the history holds images, so one is never recorded. */
export function setClipboard(content: ClipboardContent, options: WriteOptions = {}): void {
    const clipboard = St.Clipboard.get_default();
    const image = typeof content !== 'string';
    writingUnrecorded = image || options.unrecorded === true;
    try {
        if (image) clipboard.set_content(St.ClipboardType.CLIPBOARD, IMAGE_TYPE, content);
        else clipboard.set_text(St.ClipboardType.CLIPBOARD, content);
    } finally {
        writingUnrecorded = false;
    }
}
