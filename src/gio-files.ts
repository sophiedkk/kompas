import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { coded } from './error-code.js';

// The asynchronous Gio calls as promises. Each rejects with the error's domain and code only.

export function queryInfo(
    file: Gio.File,
    attributes: string,
    cancellable: Gio.Cancellable,
): Promise<Gio.FileInfo> {
    return new Promise((resolve, reject) => {
        file.query_info_async(
            attributes,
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

// NOTE: _g_local_file_info_get_from_fd (gio/glocalfileinfo.c, GLib 2.90.2) uses fstat, so a
// local stream answers for the open file, which no rename or swap changes.
export function queryStreamInfo(
    stream: Gio.FileInputStream,
    attributes: string,
    cancellable: Gio.Cancellable,
): Promise<Gio.FileInfo> {
    return new Promise((resolve, reject) => {
        stream.query_info_async(
            attributes,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (_source, result) => {
                try {
                    resolve(stream.query_info_finish(result));
                } catch (error: unknown) {
                    reject(coded(error));
                }
            },
        );
    });
}

export function openStream(
    file: Gio.File,
    cancellable: Gio.Cancellable,
): Promise<Gio.FileInputStream> {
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

/** The first `limit` bytes of `stream`, or all of them when it ends before. */
export async function readUpTo(
    stream: Gio.InputStream,
    limit: number,
    cancellable: Gio.Cancellable,
): Promise<Uint8Array> {
    const bytes = new Uint8Array(limit);
    let length = 0;
    // A read may give fewer bytes than asked before the end of the file.
    while (length < limit) {
        const part = await readBytes(stream, limit - length, cancellable);
        if (part.length === 0) break;
        bytes.set(part, length);
        length += part.length;
    }
    return bytes.subarray(0, length);
}

export function enumerate(
    folder: Gio.File,
    attributes: string,
    cancellable: Gio.Cancellable,
): Promise<Gio.FileEnumerator> {
    return new Promise((resolve, reject) => {
        folder.enumerate_children_async(
            attributes,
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

export function nextFiles(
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
