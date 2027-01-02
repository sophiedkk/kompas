import { displayName } from './display-name.js';
import { rankApps, type Tier } from './match.js';

// NOTE: docs/architecture.md section 10.13 sets these limits. No specification governs them:
// our own design.
export const SCRIPT_BYTES = 64 * 1024;
export const SCRIPT_LIMIT = 200;
const SETTING_LINES = 50;
const TITLE_LIMIT = 80;
const DESCRIPTION_LIMIT = 200;
const HINT_LIMIT = 80;

/** What a script says about itself in the comments at its top. */
export interface ScriptSettings {
    readonly title: string | null;
    readonly description: string | null;
    readonly keywords: readonly string[];
    /** The hint of a script that asks for text, which can be empty, or null for any other. */
    readonly hint: string | null;
    /** True for a script that shows one line of its output. */
    readonly message: boolean;
}

/** A script that can be approved, as it was read. */
export interface ScriptFile {
    /** The name of the file in the folder, not cleaned. */
    readonly fileName: string;
    /** The SHA-256 of its bytes, in lowercase hexadecimal. */
    readonly checksum: string;
    readonly settings: ScriptSettings;
}

/** A script as Kompas lists it. One that is not approved shows nothing of its own settings. */
export interface ListedScript {
    readonly fileName: string;
    readonly approved: boolean;
    readonly name: string;
    /** The row's second line, or null; an unapproved script has none of its own. */
    readonly description: string | null;
    readonly keywords: readonly string[];
    /** The hint of an approved script that asks for text, or null. */
    readonly hint: string | null;
}

/** Why a file cannot be approved (docs/architecture.md section 10.14). */
export type Refusal =
    | 'too-large'
    | 'not-utf-8'
    | 'nul'
    | 'no-interpreter'
    | 'unsafe-name'
    | 'other-owner'
    | 'world-writable';

/** What decides whether a file can be approved. */
export interface FileToCheck {
    readonly fileName: string;
    /** At most `SCRIPT_BYTES` and one byte of the file. */
    readonly bytes: Uint8Array;
    readonly ownedByYou: boolean;
    /** The mode of the file, as `stat` gives it. */
    readonly mode: number;
}

export type CheckedFile = { readonly refusal: Refusal } | { readonly text: string };

/** A listed script that matched, with the tier of the match. */
export interface RankedScript {
    readonly script: ListedScript;
    readonly tier: Tier;
}

// NOTE: S_IWOTH of inode(7); the sticky bit does not stop a new file in the folder.
const WORLD_WRITE = 0o002;
const UNSAFE_NAME = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const FORMAT = /\p{Cf}/gu;
const LINE_BREAK = /\r\n|\r|\n/u;
// The `s` flag, so U+2028 stays in its line and is cleaned away.
const SETTING = /^\s*(?:#|\/\/|--)\s*kompas\.(title|description|keywords|text|output):(.*)$/su;

/** True when any user may write the file or folder of this mode. */
export function isWorldWritable(mode: number): boolean {
    return (mode & WORLD_WRITE) !== 0;
}

/** False for a hidden file and for an editor's backup. */
export function isScriptName(name: string): boolean {
    return !name.startsWith('.') && !name.endsWith('~');
}

/** The first `SCRIPT_LIMIT` of `entries` by name, in that order. */
export function firstByName<T extends { readonly name: string }>(entries: readonly T[]): T[] {
    // By UTF-16 code units, so the choice does not depend on the locale.
    return entries
        .toSorted((a, b) => (a.name < b.name ? -1 : Number(a.name > b.name)))
        .slice(0, SCRIPT_LIMIT);
}

/** `text` from a script or a file name as Kompas shows it: `displayName` without format characters. */
export function cleanText(text: string): string {
    return displayName(text).replace(FORMAT, '');
}

// Cut by code points, so no pair is split.
function cut(text: string, limit: number): string {
    return Array.from(text).slice(0, limit).join('').trimEnd();
}

// The first value of each setting in the first lines; an empty one counts only for the hint.
function settingValues(text: string): Map<string, string> {
    const values = new Map<string, string>();
    for (const line of text.split(LINE_BREAK, SETTING_LINES)) {
        const [, key, raw] = SETTING.exec(line) ?? [];
        if (key === undefined || raw === undefined || values.has(key)) continue;
        const value = cleanText(raw).trim();
        if (value !== '' || key === 'text') values.set(key, value);
    }
    return values;
}

/** The settings at the top of a script (docs/architecture.md section 10.13). */
export function parseScriptSettings(text: string): ScriptSettings {
    const values = settingValues(text);
    const shown = (key: string, limit: number): string | null => {
        const value = values.get(key);
        return value === undefined ? null : cut(value, limit);
    };
    const keywords = values.get('keywords')?.split(';') ?? [];
    return {
        title: shown('title', TITLE_LIMIT),
        description: shown('description', DESCRIPTION_LIMIT),
        keywords: keywords.map((word) => word.trim()).filter((word) => word !== ''),
        hint: shown('text', HINT_LIMIT),
        message: values.get('output') === 'message',
    };
}

function decodeUtf8(bytes: Uint8Array): string | null {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return null;
    }
}

// The kernel reads `#!` from the first two bytes (execve(2)), so a byte order mark breaks it.
function hasInterpreterLine(bytes: Uint8Array): boolean {
    return bytes[0] === 0x23 && bytes[1] === 0x21;
}

function contentRefusal(bytes: Uint8Array): Refusal | null {
    if (bytes.includes(0)) return 'nul';
    return hasInterpreterLine(bytes) ? null : 'no-interpreter';
}

/** The text of a file that can be approved, or why it cannot (section 10.14). */
export function checkScriptFile({ fileName, bytes, ownedByYou, mode }: FileToCheck): CheckedFile {
    if (bytes.length > SCRIPT_BYTES) return { refusal: 'too-large' };
    const text = decodeUtf8(bytes);
    if (text === null) return { refusal: 'not-utf-8' };
    const refusal = contentRefusal(bytes);
    if (refusal !== null) return { refusal };
    if (UNSAFE_NAME.test(fileName)) return { refusal: 'unsafe-name' };
    if (!ownedByYou) return { refusal: 'other-owner' };
    return isWorldWritable(mode) ? { refusal: 'world-writable' } : { text };
}

function isPair(value: unknown): value is [string, string] {
    return (
        Array.isArray(value) &&
        value.length === 2 &&
        value.every((field) => typeof field === 'string')
    );
}

/** Narrows the unpacked `a(ss)` value of the setting to the checksum approved for each name. */
export function parseApprovals(value: unknown): Map<string, string> {
    if (!Array.isArray(value) || !value.every(isPair))
        throw new Error('the approved scripts are not a list of two texts each');
    const approvals = new Map<string, string>();
    // One entry for each file name; of two from another tool, the first counts.
    for (const [fileName, checksum] of value) {
        if (!approvals.has(fileName)) approvals.set(fileName, checksum);
    }
    return approvals;
}

/** Whether the approval covers a file with this checksum (docs/architecture.md section 10.14). */
export type ApprovalState = 'approved' | 'new' | 'changed';

export function approvalState(
    { fileName, checksum }: { readonly fileName: string; readonly checksum: string },
    approvals: ReadonlyMap<string, string>,
): ApprovalState {
    const approved = approvals.get(fileName);
    if (approved === undefined) return 'new';
    return approved === checksum ? 'approved' : 'changed';
}

/** `approvals` with `checksum` for `fileName`, or with no entry for it when `checksum` is null. */
export function withApproval(
    approvals: ReadonlyMap<string, string>,
    fileName: string,
    checksum: string | null,
): [string, string][] {
    const others = [...approvals].filter(([name]) => name !== fileName);
    return checksum === null ? others : [...others, [fileName, checksum]];
}

// The titles that more than one approved script has.
function sharedTitles(scripts: readonly ListedScript[]): Set<string> {
    const seen = new Set<string>();
    const shared = new Set<string>();
    for (const { approved, name } of scripts) {
        if (!approved) continue;
        if (seen.has(name)) shared.add(name);
        seen.add(name);
    }
    return shared;
}

function listed(file: ScriptFile, approved: boolean): ListedScript {
    const { fileName, settings } = file;
    const shownFileName = cleanText(fileName);
    if (!approved)
        return {
            fileName,
            approved,
            name: shownFileName,
            description: null,
            keywords: [],
            hint: null,
        };
    return {
        fileName,
        approved,
        name: settings.title ?? shownFileName,
        description: settings.description,
        keywords: settings.keywords,
        hint: settings.hint,
    };
}

/**
 * The scripts as Kompas lists them, by what `approvals` holds for each file name. Approved
 * scripts that share a name show their file names (docs/architecture.md section 10.13).
 */
export function listScripts(
    files: readonly ScriptFile[],
    approvals: ReadonlyMap<string, string>,
): ListedScript[] {
    const scripts = files.map((file) =>
        listed(file, approvals.get(file.fileName) === file.checksum),
    );
    const shared = sharedTitles(scripts);
    return scripts.map((script) =>
        script.approved && shared.has(script.name)
            ? { ...script, description: cleanText(script.fileName) }
            : script,
    );
}

/**
 * The scripts that match `query`, best first, by section 6.1: an approved one by its title,
 * keywords and file name, any other by its file name only, which is its name.
 */
export function rankScripts(query: string, scripts: readonly ListedScript[]): RankedScript[] {
    const candidates = scripts.map(({ approved, name, keywords, fileName }, index) => ({
        id: String(index),
        name,
        keywords,
        genericName: null,
        // The file name matches as the program name of an app does.
        executable: approved ? cleanText(fileName) : null,
    }));
    return rankApps(query, candidates, Infinity).flatMap(({ app, tier }) => {
        const script = scripts[Number(app.id)];
        return script === undefined ? [] : [{ script, tier }];
    });
}
