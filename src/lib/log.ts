/** Prefixes a log message so Kompas lines are easy to find in the journal. */
export function logLine(message: string): string {
    return `[Kompas] ${message}`;
}
