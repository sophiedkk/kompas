import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import type Tsparql from 'gi://Tsparql?version=3.0';

import { parameters, searchWords, statementText } from '../lib/file-search.js';
import { warn } from '../lib/log.js';

const BUS_NAME = 'org.freedesktop.LocalSearch3';
const SETTINGS_SCHEMA = 'org.freedesktop.Tracker3.Miner.Files';
const FOLDER_KEYS = ['index-recursive-directories', 'index-single-directories'];
// NOTE: docs/architecture.md section 6.5: the library sets no limit on a query. No
// specification governs the 2 s: our own design.
const LIMIT_MS = 2000;

/** One file of the index. */
export interface FileHit {
    readonly url: string;
    readonly name: string;
    readonly modified: GLib.DateTime | null;
    readonly folder: boolean;
}

// The GLib domain and code, or the error's class name; never a message, which can hold words.
function errorCode(error: unknown): string {
    if (error instanceof GLib.Error)
        return `${GLib.quark_to_string(error.domain)} ${String(error.code)}`;
    return error instanceof Error ? error.name : 'unknown error';
}

class IndexTimedOut extends Error {
    override name = 'timed out';
}

// Runs `run` with a cancellable of its own, and rejects when `parent` is cancelled or the limit
// passes first. A rejection after the limit is no cancellation of `parent`, so it counts as a
// failure.
function withTimeLimit<T>(
    parent: Gio.Cancellable,
    run: (own: Gio.Cancellable) => Promise<T>,
): Promise<T> {
    const own = new Gio.Cancellable();
    return new Promise((resolve, reject) => {
        let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LIMIT_MS, () => {
            timer = 0;
            reject(new IndexTimedOut());
            own.cancel();
            return GLib.SOURCE_REMOVE;
        });
        const stopTimer = (): void => {
            if (timer !== 0) GLib.source_remove(timer);
            timer = 0;
        };
        // NOTE: g_cancellable_disconnect deadlocks inside the handler
        // (https://docs.gtk.org/gio/method.Cancellable.disconnect.html), so only `finally` does.
        const handler = parent.connect(() => {
            stopTimer();
            own.cancel();
            reject(new Error('cancelled'));
        });
        run(own)
            .then(resolve, reject)
            .finally(() => {
                stopTimer();
                parent.disconnect(handler);
            });
    });
}

function execute(
    statement: Tsparql.SparqlStatement,
    cancellable: Gio.Cancellable,
): Promise<Tsparql.SparqlCursor> {
    return new Promise((resolve, reject) => {
        statement.execute_async(cancellable, (_source, result) => {
            try {
                resolve(statement.execute_finish(result));
            } catch (error: unknown) {
                // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a GLib.Error is no JS Error in GJS, and the log reads its domain
                reject(error);
            }
        });
    });
}

function nextRow(cursor: Tsparql.SparqlCursor, cancellable: Gio.Cancellable): Promise<boolean> {
    return new Promise((resolve, reject) => {
        cursor.next_async(cancellable, (_source, result) => {
            try {
                resolve(cursor.next_finish(result));
            } catch (error: unknown) {
                // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a GLib.Error is no JS Error in GJS, and the log reads its domain
                reject(error);
            }
        });
    });
}

async function readHits(
    cursor: Tsparql.SparqlCursor,
    cancellable: Gio.Cancellable,
): Promise<FileHit[]> {
    const hits: FileHit[] = [];
    try {
        while (await nextRow(cursor, cancellable))
            hits.push({
                url: cursor.get_string(0)[0] ?? '',
                name: cursor.get_string(1)[0] ?? '',
                modified: cursor.get_datetime(2),
                folder: cursor.get_boolean(3),
            });
    } finally {
        cursor.close();
    }
    return hits;
}

/**
 * GNOME's file index, LocalSearch, asked for file names over D-Bus (docs/architecture.md
 * section 6.5). Its connection is made on the first search and lives until `destroy()`.
 */
export class FileIndex {
    readonly #lifetime = new Gio.Cancellable();
    #pending: Promise<Tsparql.SparqlConnection> | null = null;
    #connection: Tsparql.SparqlConnection | null = null;
    readonly #statements = new Map<number, Tsparql.SparqlStatement>();

    /**
     * Up to `limit` files whose names hold every term, or null when the index can't answer. A
     * search that `cancellable` cancelled also gives null, without a log line.
     */
    async search(
        terms: readonly string[],
        limit: number,
        cancellable: Gio.Cancellable,
    ): Promise<readonly FileHit[] | null> {
        const words = searchWords(terms);
        try {
            if (!this.#indexesFolders()) return null;
            if (words.length === 0) return [];
            return await withTimeLimit(cancellable, (own) => this.#query(words, limit, own));
        } catch (thrown: unknown) {
            if (!cancellable.is_cancelled()) warn(`file index: ${errorCode(thrown)}`);
            return null;
        }
    }

    // Whether the index's settings are installed and name a folder to index.
    #indexesFolders(): boolean {
        const schema = Gio.SettingsSchemaSource.get_default()?.lookup(SETTINGS_SCHEMA, true);
        if (!schema) return false;
        const settings = new Gio.Settings({ settings_schema: schema });
        return FOLDER_KEYS.some((key) => schema.has_key(key) && settings.get_strv(key).length > 0);
    }

    // NOTE: a static import of a library that is not installed stops the whole extension from
    // loading, so the typelib is loaded here (docs/architecture.md section 6.5).
    async loadLibrary(): Promise<typeof Tsparql> {
        return (await import('gi://Tsparql?version=3.0')).default;
    }

    destroy(): void {
        this.#lifetime.cancel();
        this.#connection?.close();
        this.#connection = null;
        this.#statements.clear();
    }

    async #query(
        words: readonly string[],
        limit: number,
        cancellable: Gio.Cancellable,
    ): Promise<FileHit[]> {
        const connection = await this.#connect();
        if (cancellable.is_cancelled()) throw new Error('cancelled');
        let statement = this.#statements.get(words.length);
        if (statement === undefined) {
            statement = connection.query_statement(statementText(words.length, limit), null);
            this.#statements.set(words.length, statement);
        }
        // `execute_async` sends the bound values at once, so the next query may bind anew.
        for (const [name, value] of parameters(words)) statement.bind_string(name, value);
        return readHits(await execute(statement, cancellable), cancellable);
    }

    // Searches share the pending connection, which a new query does not cancel. A failed one is
    // dropped, so a later opening tries again.
    #connect(): Promise<Tsparql.SparqlConnection> {
        this.#pending ??= this.#open().catch((thrown: unknown) => {
            this.#pending = null;
            throw thrown;
        });
        return this.#pending;
    }

    async #open(): Promise<Tsparql.SparqlConnection> {
        const library = await this.loadLibrary();
        if (this.#lifetime.is_cancelled()) throw new Error('disabled');
        const connection = await new Promise<Tsparql.SparqlConnection>((resolve, reject) => {
            library.SparqlConnection.bus_new_async(
                BUS_NAME,
                null,
                Gio.DBus.session,
                this.#lifetime,
                (_source, result) => {
                    try {
                        resolve(library.SparqlConnection.bus_new_finish(result));
                    } catch (error: unknown) {
                        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a GLib.Error is no JS Error in GJS, and the log reads its domain
                        reject(error);
                    }
                },
            );
        });
        if (this.#lifetime.is_cancelled()) {
            connection.close();
            throw new Error('disabled');
        }
        this.#connection = connection;
        return connection;
    }
}
