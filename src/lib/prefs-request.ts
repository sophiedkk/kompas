/** What the preferences can be asked to open (docs/architecture.md section 10.10). */
export type RequestKind = 'alias' | 'hotkey' | 'keys' | 'script';

/** A request for one result, or for the list of keys, which has no id, made at `time`, in milliseconds since 1970. */
export interface PrefsRequest {
    readonly kind: RequestKind;
    readonly id: string;
    readonly name: string;
    readonly time: number;
}

/** A request as the setting stores it, `(kind, result id, name, time)`. */
export type RequestEntry = [kind: string, id: string, name: string, time: number];

/** The value of the key while nothing is asked. */
export const NO_REQUEST: RequestEntry = ['', '', '', 0];

// NOTE: docs/architecture.md section 10.10 sets the age limit, because the shell opens no
// window while one of another extension is open. No specification governs either number:
// our own design.
export const AGE_LIMIT_MS = 30_000;
/** How far ahead of the reader's clock a request may be, as a clock that is set back makes it. */
export const AHEAD_LIMIT_MS = 5000;

function isEntry(value: unknown): value is RequestEntry {
    return (
        Array.isArray(value) &&
        value.length === 4 &&
        value.slice(0, 3).every((field) => typeof field === 'string') &&
        typeof value[3] === 'number'
    );
}

/** Narrows the unpacked `(sssx)` value of the setting. */
export function parseRequestEntry(value: unknown): RequestEntry {
    if (!isEntry(value)) throw new Error('the request is not three texts and a time');
    return value;
}

export function toRequestEntry({ kind, id, name, time }: PrefsRequest): RequestEntry {
    return [kind, id, name, time];
}

function isKind(kind: string): kind is RequestKind {
    return kind === 'alias' || kind === 'hotkey' || kind === 'keys' || kind === 'script';
}

/** The request to act on at `now`, or null when it is empty, unknown or too old. */
export function readRequest(entry: RequestEntry, now: number): PrefsRequest | null {
    const [kind, id, name, time] = entry;
    if (!isKind(kind) || (id === '' && kind !== 'keys')) return null;
    const age = now - time;
    if (age > AGE_LIMIT_MS || age < -AHEAD_LIMIT_MS) return null;
    return { kind, id, name, time };
}
