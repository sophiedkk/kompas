import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import type Clutter from 'gi://Clutter';

import { errorCode } from './error-code.js';
import { shownFolder } from './lib/display-name.js';
import { type FileFacts, fittedSize, type Size } from './lib/preview.js';
import type { Picture } from './result.js';

const ATTRIBUTES = [
    // From the name, so no file is opened.
    'standard::fast-content-type',
    'standard::size',
    'standard::type',
    'time::modified',
    'thumbnail::*',
].join(',');

/** What the pane shows of a file; `thumbnail` is the path of a valid one. */
export interface FileRead extends FileFacts {
    readonly thumbnail: string | null;
}

/** A decoded thumbnail at the size the pane shows it. */
export interface Thumbnail {
    readonly content: Clutter.Content;
    readonly width: number;
    readonly height: number;
}

/** A failure that keeps only the GLib domain and code: a message can carry the file's path. */
class CodedError extends Error {
    constructor(readonly code: string) {
        super(code);
        this.name = code;
    }
}

function coded(thrown: unknown): CodedError {
    return new CodedError(errorCode(thrown));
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

/** Reads the details of the file at `uri` in a worker thread (g_file_real_query_info_async). */
export async function readFileDetails(
    uri: string,
    cancellable: Gio.Cancellable,
): Promise<FileRead> {
    const file = Gio.File.new_for_uri(uri);
    const info = await queryInfo(file, cancellable);
    const folder = info.get_file_type() === Gio.FileType.DIRECTORY;
    const contentType = info.get_attribute_string('standard::fast-content-type');
    return {
        type: contentType === null ? null : Gio.content_type_get_description(contentType),
        size: folder ? null : GLib.format_size(info.get_size()),
        modified: modifiedDate(info),
        folder: folderOf(file),
        thumbnail: validThumbnail(info),
    };
}

function openStream(path: string, cancellable: Gio.Cancellable): Promise<Gio.FileInputStream> {
    const file = Gio.File.new_for_path(path);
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

// NOTE: docs/architecture.md section 5.9: gdk_pixbuf_new_from_stream_at_scale_async decodes in
// a thread and keeps the proportions within the given box, and a broken image rejects.
async function decode(
    stream: Gio.InputStream,
    { width, height }: Size,
    cancellable: Gio.Cancellable,
): Promise<GdkPixbuf.Pixbuf> {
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

function pictureSize(path: string, cancellable: Gio.Cancellable): Promise<Size> {
    return new Promise((resolve, reject) => {
        GdkPixbuf.Pixbuf.get_file_info_async(path, cancellable, (_source, result) => {
            try {
                const [format, width, height] = GdkPixbuf.Pixbuf.get_file_info_finish(result);
                if (format === null) reject(new CodedError('unknown image format'));
                else resolve({ width, height });
            } catch (error: unknown) {
                reject(coded(error));
            }
        });
    });
}

// NOTE: the screenshot notification in js/ui/screenshot.js (tag 51.2) fills an
// St.ImageContent the same way; st-texture-cache.c would keep a monitor per image.
function imageContent(pixbuf: GdkPixbuf.Pixbuf): Thumbnail {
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
    box: Size,
    cancellable: Gio.Cancellable,
): Promise<Thumbnail> {
    const size = fittedSize(await pictureSize(path, cancellable), box);
    const stream = await openStream(path, cancellable);
    return imageContent(await decode(stream, size, cancellable));
}

/** Decodes a PNG held in memory to fit `box`, never enlarged (section 10.12). */
export async function decodePicture(
    picture: Picture,
    box: Size,
    cancellable: Gio.Cancellable,
): Promise<Thumbnail> {
    const stream = Gio.MemoryInputStream.new_from_bytes(picture.bytes);
    return imageContent(await decode(stream, fittedSize(picture, box), cancellable));
}
