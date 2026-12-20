/** Prefixes a log message so Kompas lines are easy to find in the journal. */
export function logLine(message: string): string {
    return `[Kompas] ${message}`;
}

/** Logs a prefixed message at warning level. */
export function warn(message: string): void {
    console.warn(logLine(message));
}

/** Logs a prefixed message at error level. */
export function error(message: string): void {
    console.error(logLine(message));
}
