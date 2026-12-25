import Gio from 'gi://Gio';

import { gettext as _, ngettext } from 'resource:///org/gnome/shell/extensions/extension.js';

import { errorCode } from './error-code.js';
import { warn } from './lib/log.js';
import { detailsText } from './lib/preview.js';
import {
    type FileRead,
    readFolder,
    readTextSnippet,
    readThumbnail,
    scaledThumbnail,
} from './preview-file.js';
import type { PreviewView } from './preview-view.js';
import type { Thumbnailer } from './thumbnailer.js';

/** What a read of a file's content works with. */
export interface ContentRead {
    readonly view: PreviewView;
    readonly thumbnailer: Thumbnailer;
    /** Ends the read; nothing is shown or saved after it. */
    readonly cancellable: Gio.Cancellable;
    /** The result's id as a log line may name it. */
    readonly logId: string;
}

// A failed read keeps what the pane shows and logs the code only (section 5.13).
function failed(read: ContentRead, what: string, thrown: unknown): void {
    if (read.cancellable.is_cancelled()) return;
    warn(`preview of ${read.logId}: ${what} failed: ${errorCode(thrown)}`);
}

async function showFolder(read: ContentRead, file: FileRead): Promise<void> {
    try {
        const { count, names } = await readFolder(file.uri, read.cancellable);
        if (read.cancellable.is_cancelled()) return;
        const size =
            count === null
                ? _('More than 1,000 items')
                : ngettext('%d item', '%d items', count).replace('%d', String(count));
        read.view.details = detailsText({ ...file, size });
        read.view.contents = names;
    } catch (thrown: unknown) {
        failed(read, 'reading the folder', thrown);
    }
}

async function showCached(read: ContentRead, path: string): Promise<void> {
    try {
        const thumbnail = await readThumbnail(path, read.view.pictureBox, read.cancellable);
        if (!read.cancellable.is_cancelled()) read.view.showImage(thumbnail);
    } catch (thrown: unknown) {
        failed(read, 'the thumbnail', thrown);
    }
}

// True when a new thumbnail shows.
async function showNew(read: ContentRead, file: FileRead): Promise<boolean> {
    const { uri, contentType: type, mtime } = file;
    if (type === null || mtime === null) return false;
    const source = { uri, type, mtime };
    let pixbuf;
    try {
        pixbuf = await read.thumbnailer.generate(source, read.cancellable);
        if (pixbuf === null) return false;
        read.view.showImage(scaledThumbnail(pixbuf, read.view.pictureBox));
    } catch (thrown: unknown) {
        failed(read, 'the thumbnail', thrown);
        return false;
    }
    try {
        await read.thumbnailer.save(pixbuf, source, read.cancellable);
    } catch (thrown: unknown) {
        failed(read, 'saving the thumbnail', thrown);
    }
    return true;
}

async function showText(read: ContentRead, file: FileRead): Promise<void> {
    if (file.contentType === null || !Gio.content_type_is_a(file.contentType, 'text/plain')) return;
    try {
        const text = await readTextSnippet(file.uri, read.cancellable);
        if (text !== null && !read.cancellable.is_cancelled()) read.view.showText(text);
    } catch (thrown: unknown) {
        failed(read, 'reading the text', thrown);
    }
}

/**
 * Shows what `file` holds, after its details: a folder's items, or a thumbnail, or a text
 * file's first lines (docs/architecture.md section 5.13).
 */
export async function showContent(read: ContentRead, file: FileRead): Promise<void> {
    if (file.kind === 'folder') return showFolder(read, file);
    if (file.thumbnail !== null) return showCached(read, file.thumbnail);
    // Only a regular file: reading a pipe would never end.
    if (file.kind !== 'regular') return;
    if (await showNew(read, file)) return;
    if (!read.cancellable.is_cancelled()) await showText(read, file);
}
