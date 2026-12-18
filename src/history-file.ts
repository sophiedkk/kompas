import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type { HistoryFile } from './lib/history.js';

const FOLDER = 'kompas';
const NAME = 'history.json';
const CORRUPT_NAME = 'history.json.corrupt';

// The GLib domain and code only: a message can carry the file's path.
function safeError(error: unknown): Error {
    if (error instanceof GLib.Error)
        return new Error(`${GLib.quark_to_string(error.domain)} ${String(error.code)}`);
    return new Error('unknown error');
}

function isError(error: unknown, code: number): boolean {
    return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, code);
}

/**
 * `$XDG_DATA_HOME/kompas/history.json` through Gio's asynchronous calls, all cancelled by
 * `close()` (docs/architecture.md section 8.2).
 */
export class GioHistoryFile implements HistoryFile {
    readonly #folder: Gio.File;
    readonly #file: Gio.File;
    readonly #cancellable = new Gio.Cancellable();

    constructor() {
        // NOTE: docs/architecture.md section 8.2: ExtensionBase gives no data folder
        // (js/extensions/sharedInternals.js, tag 51.2), so the path follows the XDG base dirs.
        this.#folder = Gio.File.new_for_path(
            GLib.build_filenamev([GLib.get_user_data_dir(), FOLDER]),
        );
        this.#file = this.#folder.get_child(NAME);
    }

    load(): Promise<string | null> {
        return new Promise((resolve, reject) => {
            this.#file.load_contents_async(this.#cancellable, (file, result) => {
                try {
                    const [, contents] = (file ?? this.#file).load_contents_finish(result);
                    resolve(new TextDecoder().decode(contents));
                } catch (error: unknown) {
                    if (isError(error, Gio.IOErrorEnum.NOT_FOUND)) resolve(null);
                    else reject(safeError(error));
                }
            });
        });
    }

    async save(text: string): Promise<void> {
        await this.#makeFolder();
        await new Promise<void>((resolve, reject) => {
            // NOTE: g_file_replace_contents_bytes_async in gio/gfile.c (GLib 2.90.2) holds the
            // bytes until it is done and replaces a local file atomically; PRIVATE makes a new
            // file readable by the user only (gioenums.h), since it holds typed prefixes.
            this.#file.replace_contents_bytes_async(
                new GLib.Bytes(new TextEncoder().encode(text)),
                null,
                false,
                Gio.FileCreateFlags.PRIVATE,
                this.#cancellable,
                (file, result) => {
                    try {
                        (file ?? this.#file).replace_contents_finish(result);
                        resolve();
                    } catch (error: unknown) {
                        reject(safeError(error));
                    }
                },
            );
        });
    }

    async setAside(): Promise<void> {
        const corrupt = this.#folder.get_child(CORRUPT_NAME);
        await new Promise<void>((resolve, reject) => {
            corrupt.delete_async(GLib.PRIORITY_DEFAULT, this.#cancellable, (file, result) => {
                try {
                    (file ?? corrupt).delete_finish(result);
                    resolve();
                } catch (error: unknown) {
                    if (isError(error, Gio.IOErrorEnum.NOT_FOUND)) resolve();
                    else reject(safeError(error));
                }
            });
        });
        // NOTE: g_local_file_set_display_name in gio/glocalfile.c (GLib 2.90.2) refuses an
        // existing target with G_IO_ERROR_EXISTS, so the older copy is deleted first.
        await new Promise<void>((resolve, reject) => {
            this.#file.set_display_name_async(
                CORRUPT_NAME,
                GLib.PRIORITY_DEFAULT,
                this.#cancellable,
                (file, result) => {
                    try {
                        (file ?? this.#file).set_display_name_finish(result);
                        resolve();
                    } catch (error: unknown) {
                        reject(safeError(error));
                    }
                },
            );
        });
    }

    close(): void {
        this.#cancellable.cancel();
    }

    #makeFolder(): Promise<void> {
        return new Promise((resolve, reject) => {
            this.#folder.make_directory_async(
                GLib.PRIORITY_DEFAULT,
                this.#cancellable,
                (folder, result) => {
                    try {
                        (folder ?? this.#folder).make_directory_finish(result);
                        resolve();
                    } catch (error: unknown) {
                        if (isError(error, Gio.IOErrorEnum.EXISTS)) resolve();
                        else reject(safeError(error));
                    }
                },
            );
        });
    }
}
