import { displayName } from './display-name.js';

// NOTE: docs/architecture.md section 5.13: the limits are our own design.
/** How much of a text file the pane reads. */
export const SNIPPET_BYTES = 4096;
const SNIPPET_LINES = 16;
/** How many entries of a folder count. */
export const FOLDER_ENTRIES = 1000;
const SHOWN_LINES = 8;

// The number of bytes of a UTF-8 sequence that starts with `lead` (RFC 3629 section 3).
function sequenceLength(lead: number): number {
    if (lead >= 0xf0) return 4;
    if (lead >= 0xe0) return 3;
    return lead >= 0xc0 ? 2 : 1;
}

// `bytes` without a last character that the read limit cut in two.
function withoutCutCharacter(bytes: Uint8Array): Uint8Array {
    let start = bytes.length - 1;
    // A continuation byte is 10xxxxxx, and a character has at most three.
    while (start > bytes.length - 4 && ((bytes[start] ?? 0) & 0xc0) === 0x80) start--;
    const whole = start + sequenceLength(bytes[start] ?? 0) <= bytes.length;
    return whole ? bytes : bytes.subarray(0, start);
}

function decodeUtf8(bytes: Uint8Array): string | null {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return null;
    }
}

/**
 * The first lines of a text file from its first bytes, or null when they are no text to show:
 * a NUL byte, no UTF-8, or no visible character.
 */
export function textSnippet(bytes: Uint8Array): string | null {
    if (bytes.includes(0)) return null;
    const text = decodeUtf8(bytes.length < SNIPPET_BYTES ? bytes : withoutCutCharacter(bytes));
    if (text === null) return null;
    const lines = text
        .split(/\r\n|\r|\n/)
        .slice(0, SNIPPET_LINES)
        .join('\n')
        .trimEnd();
    return /[^\s\p{C}]/u.test(lines) ? lines : null;
}

/** An entry of a folder, as it was read. */
export interface FolderEntry {
    readonly name: string;
    readonly hidden: boolean;
    readonly folder: boolean;
}

/** What the pane shows of a folder; `count` is null when it holds more than was counted. */
export interface FolderContents {
    readonly count: number | null;
    readonly names: readonly string[];
}

/**
 * The count and first names of a folder's `entries`, folders first. More entries than
 * `FOLDER_ENTRIES` mean the read stopped early.
 */
export function folderContents(entries: readonly FolderEntry[]): FolderContents {
    const shown = entries.slice(0, FOLDER_ENTRIES).filter((entry) => !entry.hidden);
    const names = shown
        .map((entry) => ({ folder: entry.folder, name: displayName(entry.name) }))
        .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
        .slice(0, SHOWN_LINES)
        .map((entry) => entry.name);
    return { count: entries.length > FOLDER_ENTRIES ? null : shown.length, names };
}

/** The window titles the pane lists, the first ones of `titles`. */
export function shownTitles(titles: readonly string[]): string[] {
    return titles.slice(0, SHOWN_LINES).map(displayName);
}
