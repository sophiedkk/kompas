// What Kompas takes from a script's output (docs/architecture.md section 10.15).

import { cleanText } from './scripts.js';

// NOTE: docs/architecture.md section 10.15 sets these limits. No specification governs them:
// our own design.
export const OUTPUT_BYTES = 64 * 1024;
export const OUTPUT_RUNS = 4;
const LINE_LIMIT = 200;
const LINE_BREAK = /\r\n|\r|\n/u;

/**
 * The first line of `bytes` with content, cleaned as a script's own settings are and cut at
 * 200 characters, or null when no line has any.
 */
export function firstLine(bytes: Uint8Array): string | null {
    // Bytes that are no UTF-8 show as U+FFFD: output is shown, never run.
    for (const line of new TextDecoder().decode(bytes).split(LINE_BREAK)) {
        const text = cleanText(line).trim();
        // Cut by code points, so no pair is split.
        if (text !== '') return Array.from(text).slice(0, LINE_LIMIT).join('').trimEnd();
    }
    return null;
}
