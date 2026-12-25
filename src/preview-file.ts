import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import type Clutter from 'gi://Clutter';

import { CodedError, coded } from './error-code.js';
import { shownFolder } from './lib/display-name.js';
import {
    FOLDER_ENTRIES,
    type FolderContents,
    type FolderEntry,
    folderContents,
    SNIPPET_BYTES,
    textSnippet,
} from './lib/preview-content.js';
import type { FileFacts } from './lib/preview.js';

const ATTRIBUTES = [
    // From the name, so no file is opened.
    'standard::fast-content-type',
    'standard::size',
    'standard::type',
    'time::modified',
    'thumbnail::*',
].join(',');

const ENTRY_ATTRIBUTES = 'standard::display-name,standard::is-hidden,standard::type';
// How many entries one call to the enumerator asks for.
const ENTRY_BATCH = 100;

/** What the pane shows of a file, and what it needs to read more of it. */
export interface FileRead extends FileFacts {
    /** The path of a valid thumbnail. */
    readonly thumbnail: string | null;
    readonly kind: 'folder' | 'regular' | 'other';
    /** The URI as GIO writes it, which names the thumbnail in the cache. */
    readonly uri: string;
    readonly contentType: string | null;
    /** Seconds since 1970, or null without a modification time. */
    readonly mtime: number | null;
}

/** The room a thumbnail has, in pixels. */
export interface Box {
    readonly width: number;
    readonly height: number;
}

/** A decoded thumbnail at the size the pane shows it. */
export interface Thumbnail {
    readonly content: Clutter.Content;
    readonly width: number;
    readonly height: number;
}

function queryInfo(file: Gio.File, cancellable: Gio.Cancellable): Promise<Gio.FileInfo> {
    return new Promise((resolve, reject) => {
        file.query_info_async(
            ATTRIBUTES,
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (source, result) => {
                try {
                    resolve((source ?? file).query_info_finish(result));
                } catch (error: unknown) {
                    reject(coded(error));
                }
            },
        );
    });
}

// NOTE: docs/architecture.md section 6.5: a missing time shows no date, and the index stores
// one as 1970-01-01. GIO gives UTC, so to_local() comes first (section 5.9).
function modifiedDate(info: Gio.FileInfo): string | null {
    if (!info.has_attribute('time::modified')) return null;
    const time = info.get_modification_date_time();
    if (time === null || time.to_unix() === 0) return null;
    return time.to_local()?.format('%c') ?? null;
}

// NOTE: get_thumbnail_attributes in gio/glocalfileinfo.c (GLib 2.90.2) gives the path of an
// outdated thumbnail too, so only thumbnail::is-valid makes it usable.
function validThumbnail(info: Gio.FileInfo): string | null {
    if (!info.has_attribute('thumbnail::is-valid')) return null;
    if (!info.get_attribute_boolean('thumbnail::is-valid')) return null;
    return info.get_attribute_byte_string('thumbnail::path');
}

// NOTE: docs/architecture.md section 6.5: get_path() throws in GJS for a name that is not
// UTF-8, so the folder shows its parse name, which is the path for a local file.
function folderOf(file: Gio.File): string | null {
    const parent = file.get_parent();
    return parent === null ? null : shownFolder(parent.get_parse_name(), GLib.get_home_dir());
}

function kindOf(info: Gio.FileInfo): FileRead['kind'] {
    const type = info.get_file_type();
    if (type === Gio.FileType.DIRECTORY) return 'folder';
    return type === Gio.FileType.REGULAR ? 'regular' : 'other';
}

/** Reads the details of the file at `uri` in a worker thread (g_file_real_query_info_async). */
export async function readFileDetails(
    uri: string,
    cancellable: Gio.Cancellable,
): Promise<FileRead> {
    const file = Gio.File.new_for_uri(uri);
    const info = await queryInfo(file, cancellable);
    const kind = kindOf(info);
    const contentType = info.get_attribute_string('standard::fast-content-type');
    return {
        type: contentType === null ? null : Gio.content_type_get_description(contentType),
        size: kind === 'folder' ? null : GLib.format_size(info.get_size()),
        modified: modifiedDate(info),
        folder: folderOf(file),
        thumbnail: validThumbnail(info),
        kind,
        uri: file.get_uri(),
        contentType,
        mtime: info.has_attribute('time::modified')
            ? info.get_attribute_uint64('time::modified')
            : null,
    };
}

function openStream(file: Gio.File, cancellable: Gio.Cancellable): Promise<Gio.FileInputStream> {
    return new Promise((resolve, reject) => {
        file.read_async(GLib.PRIORITY_DEFAULT, cancellable, (source, result) => {
            try {
                resolve((source ?? file).read_finish(result));
            } catch (error: unknown) {
                reject(coded(error));
            }
        });
    });
}

function readBytes(
    stream: Gio.InputStream,
    count: number,
    cancellable: Gio.Cancellable,
): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
        stream.read_bytes_async(count, GLib.PRIORITY_DEFAULT, cancellable, (_source, result) => {
            try {
                resolve(stream.read_bytes_finish(result).toArray());
            } catch (error: unknown) {
                reject(coded(error));
            }
        });
    });
}

/** The first lines of the text file at `uri`, or null when it holds no text to show. */
export async function readTextSnippet(
    uri: string,
    cancellable: Gio.Cancellable,
): Promise<string | null> {
    const stream = await openStream(Gio.File.new_for_uri(uri), cancellable);
    try {
        const bytes = new Uint8Array(SNIPPET_BYTES);
        let length = 0;
        // A read may give fewer bytes than asked before the end of the file.
        while (length < SNIPPET_BYTES) {
            const part = await readBytes(stream, SNIPPET_BYTES - length, cancellable);
            if (part.length === 0) break;
            bytes.set(part, length);
            length += part.length;
        }
        return textSnippet(bytes.subarray(0, length));
    } finally {
        stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
    }
}

function enumerate(folder: Gio.File, cancellable: Gio.Cancellable): Promise<Gio.FileEnumerator> {
    return new Promise((resolve, reject) => {
        folder.enumerate_children_async(
            ENTRY_ATTRIBUTES,
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (source, result) => {
                try {
                    resolve((source ?? folder).enumerate_children_finish(result));
                } catch (error: unknown) {
                    reject(coded(error));
                }
            },
        );
    });
}

function nextFiles(
    enumerator: Gio.FileEnumerator,
    count: number,
    cancellable: Gio.Cancellable,
): Promise<Gio.FileInfo[]> {
    return new Promise((resolve, reject) => {
        enumerator.next_files_async(
            count,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (_source, result) => {
                try {
                    resolve(enumerator.next_files_finish(result));
                } catch (error: unknown) {
                    reject(coded(error));
                }
            },
        );
    });
}

function folderEntry(info: Gio.FileInfo): FolderEntry {
    return {
        name: info.get_display_name(),
        hidden: info.get_is_hidden(),
        folder: info.get_file_type() === Gio.FileType.DIRECTORY,
    };
}

/** Counts the folder at `uri` and names its first entries. */
export async function readFolder(
    uri: string,
    cancellable: Gio.Cancellable,
): Promise<FolderContents> {
    const enumerator = await enumerate(Gio.File.new_for_uri(uri), cancellable);
    try {
        const entries: FolderEntry[] = [];
        // One entry past the limit tells that the folder holds more.
        while (entries.length <= FOLDER_ENTRIES) {
            const wanted = Math.min(ENTRY_BATCH, FOLDER_ENTRIES + 1 - entries.length);
            const infos = await nextFiles(enumerator, wanted, cancellable);
            if (infos.length === 0) break;
            entries.push(...infos.map(folderEntry));
        }
        return folderContents(entries);
    } finally {
        enumerator.close_async(GLib.PRIORITY_DEFAULT, null, null);
    }
}

// NOTE: docs/architecture.md section 5.9: gdk_pixbuf_new_from_stream_at_scale_async decodes in
// a thread and keeps the proportions within the given box, and a broken image rejects.
async function decode(
    path: string,
    width: number,
    height: number,
    cancellable: Gio.Cancellable,
): Promise<GdkPixbuf.Pixbuf> {
    const stream = await openStream(Gio.File.new_for_path(path), cancellable);
    try {
        return await new Promise((resolve, reject) => {
            GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(
                stream,
                width,
                height,
                true,
                cancellable,
                (_source, result) => {
                    try {
                        resolve(GdkPixbuf.Pixbuf.new_from_stream_finish(result));
                    } catch (error: unknown) {
                        reject(coded(error));
                    }
                },
            );
        });
    } finally {
        stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
    }
}

function pictureSize(path: string, cancellable: Gio.Cancellable): Promise<[number, number]> {
    return new Promise((resolve, reject) => {
        GdkPixbuf.Pixbuf.get_file_info_async(path, cancellable, (_source, result) => {
            try {
                const [format, width, height] = GdkPixbuf.Pixbuf.get_file_info_finish(result);
                if (format === null) reject(new CodedError('unknown image format'));
                else resolve([width, height]);
            } catch (error: unknown) {
                reject(coded(error));
            }
        });
    });
}

// The scale that fits `width` by `height` in the box, never above 1.
function fit(width: number, height: number, box: Box): { width: number; height: number } {
    const scale = Math.min(1, box.width / width, box.height / height);
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
    };
}

// NOTE: the screenshot notification in js/ui/screenshot.js (tag 51.2) fills an
// St.ImageContent the same way; st-texture-cache.c would keep a monitor per image.
function imageOf(pixbuf: GdkPixbuf.Pixbuf): Thumbnail {
    const size = { width: pixbuf.get_width(), height: pixbuf.get_height() };
    const content = St.ImageContent.new_with_preferred_size(size.width, size.height);
    // new_with_preferred_size is typed as Clutter.Content, and returns an StImageContent.
    if (!(content instanceof St.ImageContent)) throw new Error('not an image content');
    content.set_bytes(
        global.stage.context.get_backend().get_cogl_context(),
        pixbuf.read_pixel_bytes(),
        pixbuf.get_has_alpha() ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888,
        size.width,
        size.height,
        pixbuf.get_rowstride(),
    );
    return { content, ...size };
}

/** Decodes the thumbnail at `path` to fit `box`, never enlarged. */
export async function readThumbnail(
    path: string,
    box: Box,
    cancellable: Gio.Cancellable,
): Promise<Thumbnail> {
    const [ownWidth, ownHeight] = await pictureSize(path, cancellable);
    const size = fit(ownWidth, ownHeight, box);
    return imageOf(await decode(path, size.width, size.height, cancellable));
}

/** A thumbnail already in memory, scaled down to fit `box`. */
export function scaledThumbnail(pixbuf: GdkPixbuf.Pixbuf, box: Box): Thumbnail {
    const [width, height] = [pixbuf.get_width(), pixbuf.get_height()];
    const size = fit(width, height, box);
    if (size.width === width && size.height === height) return imageOf(pixbuf);
    const scaled = pixbuf.scale_simple(size.width, size.height, GdkPixbuf.InterpType.BILINEAR);
    if (scaled === null) throw new CodedError('scaling failed');
    return imageOf(scaled);
}
