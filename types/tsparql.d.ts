// @girs ships no types for Tsparql. This declares the calls Kompas makes, as the Tsparql 3.0
// typelib of tinysparql 3.12.0 exposes them.
// TODO(#26): drop this file once @girs types Tsparql.
declare module 'gi://Tsparql?version=3.0' {
    import type Gio from 'gi://Gio';
    import type GLib from 'gi://GLib';

    namespace Tsparql {
        interface SparqlCursor {
            next_async(
                cancellable: Gio.Cancellable | null,
                callback: (source: SparqlCursor, result: Gio.AsyncResult) => void,
            ): void;
            next_finish(result: Gio.AsyncResult): boolean;
            /** The value and its length; null for an unbound column. */
            get_string(column: number): [string | null, number];
            get_boolean(column: number): boolean;
            get_datetime(column: number): GLib.DateTime | null;
            close(): void;
        }

        interface SparqlStatement {
            bind_string(name: string, value: string): void;
            execute_async(
                cancellable: Gio.Cancellable | null,
                callback: (source: SparqlStatement, result: Gio.AsyncResult) => void,
            ): void;
            execute_finish(result: Gio.AsyncResult): SparqlCursor;
        }

        interface SparqlConnection {
            query_statement(sparql: string, cancellable: Gio.Cancellable | null): SparqlStatement;
            close(): void;
        }

        const SparqlConnection: {
            bus_new_async(
                serviceName: string,
                objectPath: string | null,
                connection: Gio.DBusConnection | null,
                cancellable: Gio.Cancellable | null,
                callback: (source: null, result: Gio.AsyncResult) => void,
            ): void;
            bus_new_finish(result: Gio.AsyncResult): SparqlConnection;
        };
    }

    export default Tsparql;
}
