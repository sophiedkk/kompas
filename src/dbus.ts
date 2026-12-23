import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// NOTE: docs/architecture.md section 6.3: the shell waits the GDBus default of about 25 s
// (g-default-timeout); Kompas gives up after 5 s. Our own design.
const CALL_TIMEOUT_MS = 5000;

/** The message bus a call or a proxy goes to. */
export type Bus = 'session' | 'system';

/** What one D-Bus method call needs; `flags` defaults to `NONE`. */
export interface DBusCallOptions {
    /** Defaults to the session bus. */
    readonly bus?: Bus;
    readonly name: string;
    readonly path: string;
    readonly interfaceName: string;
    readonly method: string;
    readonly parameters: GLib.Variant | null;
    readonly replyType: string;
    readonly flags?: Gio.DBusCallFlags;
    /** Null for a call that must not be cancelled, because cancelling drops its reply. */
    readonly cancellable: Gio.Cancellable | null;
    /** Defaults to 5 s; `GLib.MAXINT32` waits for the reply without a limit. */
    readonly timeoutMs?: number;
}

/**
 * A method call on a message bus as a promise, shared by the shell and the preferences
 * process, so it connects no signals. A failure rejects with the `GLib.Error`.
 */
export function dbusCall(options: DBusCallOptions): Promise<GLib.Variant> {
    // NOTE: g_dbus_connection_call and g_dbus_connection_call_finish
    // (https://docs.gtk.org/gio/method.DBusConnection.call.html): the reply type makes GDBus
    // reject a reply of another type, and call_finish throws the call's error.
    const connection = options.bus === 'system' ? Gio.DBus.system : Gio.DBus.session;
    return new Promise((resolve, reject) => {
        connection.call(
            options.name,
            options.path,
            options.interfaceName,
            options.method,
            options.parameters,
            new GLib.VariantType(options.replyType),
            options.flags ?? Gio.DBusCallFlags.NONE,
            options.timeoutMs ?? CALL_TIMEOUT_MS,
            options.cancellable,
            (_source, result) => {
                try {
                    resolve(connection.call_finish(result));
                } catch (error: unknown) {
                    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a GLib.Error is no JS Error in GJS, and callers match on it
                    reject(
                        error instanceof GLib.Error || error instanceof Error
                            ? error
                            : new Error(String(error)),
                    );
                }
            },
        );
    });
}

/**
 * A D-Bus error as Kompas may log it: its D-Bus error name, or the GLib domain and code. Never
 * the message, which a service may build from typed text (docs/architecture.md section 4.6).
 */
export function dbusErrorName(error: unknown): string {
    if (!(error instanceof GLib.Error)) return 'unknown error';
    return (
        Gio.DBusError.get_remote_error(error) ??
        `${GLib.quark_to_string(error.domain)} ${String(error.code)}`
    );
}
