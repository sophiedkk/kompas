import { isScriptResultId, providerPart } from './result-id.js';

/** Receives one log message; the caller adds the prefix and picks the level. */
export type Report = (message: string) => void;

// NOTE: SpiderMonkey writes one `function@uri:line:column` frame per stack line
// (https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Error/stack).
// Other lines, such as the message line another engine puts first, are skipped.
const FRAME = /^([^@]*)@(.*):(\d+):(\d+)$/;

function topFrame(stack: string, message: string): string | null {
    for (const line of stack.split('\n')) {
        if (message !== '' && line.includes(message)) continue;
        const match = FRAME.exec(line);
        if (match === null) continue;
        const [, name = '', location = '', row = '', column = ''] = match;
        return `${name}@${location.slice(location.lastIndexOf('/') + 1)}:${row}:${column}`;
    }
    return null;
}

/**
 * Describes a thrown value by its error name and top stack frame. The message is left
 * out, because it can carry typed text (docs/architecture.md section 4.6).
 */
export function describeThrown(error: unknown): string {
    const name = error instanceof Error ? error.name : `thrown ${typeof error}`;
    const stack =
        typeof error === 'object' && error !== null && 'stack' in error ? error.stack : undefined;
    const message = error instanceof Error ? error.message : '';
    const frame = typeof stack === 'string' ? topFrame(stack, message) : null;
    return frame === null ? name : `${name} at ${frame}`;
}

/**
 * Runs `run` and returns its value. When it throws, `report` gets `<label> failed` with
 * the error described by `describeThrown`, and `fallback` is returned.
 */
export function contained<T>(label: string, run: () => T, fallback: T, report: Report): T {
    try {
        return run();
    } catch (error: unknown) {
        report(`${label} failed: ${describeThrown(error)}`);
        return fallback;
    }
}

/**
 * The id of a result as Kompas may log it. A provider picks its own result ids, and one
 * can hold the typed terms, so only the `provider:<desktop id>` part is kept. A script's id
 * holds its file name, so it is `script` alone (docs/architecture.md section 10.13).
 */
export function loggableId(id: string): string {
    // NOTE: GetInitialResultSet in data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml
    // (tag 51.2): identifiers "may be chosen freely by the provider".
    if (isScriptResultId(id)) return 'script';
    return providerPart(id) ?? id;
}
