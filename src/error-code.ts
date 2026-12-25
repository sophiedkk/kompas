import GLib from 'gi://GLib';

/** A failure that keeps only the GLib domain and code: a message can carry a file's path. */
export class CodedError extends Error {
    constructor(readonly code: string) {
        super(code);
        this.name = code;
    }
}

/** `thrown` without its message, to reject a promise with. */
export function coded(thrown: unknown): CodedError {
    return new CodedError(errorCode(thrown));
}

/**
 * The GLib domain and code of an error, or its class name, for a log line. Never the message,
 * which can carry a path or typed words.
 */
export function errorCode(thrown: unknown): string {
    if (thrown instanceof GLib.Error)
        return `${GLib.quark_to_string(thrown.domain)} ${String(thrown.code)}`;
    return thrown instanceof Error ? thrown.name : 'unknown error';
}
