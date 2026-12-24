import GLib from 'gi://GLib';

/**
 * The GLib domain and code of an error, or its class name, for a log line. Never the message,
 * which can carry a path or typed words.
 */
export function errorCode(thrown: unknown): string {
    if (thrown instanceof GLib.Error)
        return `${GLib.quark_to_string(thrown.domain)} ${String(thrown.code)}`;
    return thrown instanceof Error ? thrown.name : 'unknown error';
}
