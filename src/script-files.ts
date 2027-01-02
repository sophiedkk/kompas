import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { CodedError } from './error-code.js';
import {
    enumerate,
    nextFiles,
    openStream,
    queryInfo,
    queryStreamInfo,
    readUpTo,
} from './gio-files.js';
import {
    checkScriptFile,
    firstByName,
    isScriptName,
    isWorldWritable,
    parseScriptSettings,
    type Refusal,
    SCRIPT_BYTES,
    type ScriptFile,
} from './lib/scripts.js';

// What tells that a file changed (docs/architecture.md section 10.13).
const STAMP_ATTRIBUTES = [
    'unix::inode',
    'standard::size',
    'time::modified',
    'time::modified-usec',
    'time::changed',
    'time::changed-usec',
];
const ENTRY_ATTRIBUTES = [
    'standard::name',
    'standard::display-name',
    'standard::type',
    'access::can-execute',
    ...STAMP_ATTRIBUTES,
].join(',');
const STREAM_ATTRIBUTES = ['standard::type', 'unix::mode', 'unix::uid', ...STAMP_ATTRIBUTES].join(
    ',',
);
// How many entries one call to the enumerator asks for.
const ENTRY_BATCH = 100;

/** The folder of your scripts (docs/architecture.md section 10.13). */
export function scriptsFolder(): Gio.File {
    return Gio.File.new_for_path(
        GLib.build_filenamev([GLib.get_user_config_dir(), 'kompas', 'scripts']),
    );
}

/** A file that was read: its script, or null when it cannot be approved. */
export interface ReadScript {
    readonly stamp: string;
    readonly script: ScriptFile | null;
}

/** The files read so far, by name. */
export type ReadScripts = Map<string, ReadScript>;

interface Candidate {
    /** For a name that is not UTF-8, the name as it can be shown. */
    readonly name: string;
    readonly stamp: string;
    /** False for a name that is not UTF-8, which nothing can open. */
    readonly utf8: boolean;
}

/** Why a file cannot be approved, or its bytes with their checksum, and the same as text. */
export type Inspected =
    | { readonly refusal: Refusal }
    | { readonly text: string; readonly bytes: Uint8Array; readonly checksum: string };

/** What a read of the folder found, and how many of its files could not be read. */
export interface FolderRead {
    readonly files: ReadScripts;
    readonly failed: number;
}

function stampOf(info: Gio.FileInfo): string {
    return STAMP_ATTRIBUTES.map((name) => info.get_attribute_as_string(name) ?? '').join(' ');
}

// NOTE: gjs_string_from_filename (gjs/jsapi-util-string.cpp, GJS 1.90.0) fails on a name that
// is not UTF-8, and such a file cannot be approved (docs/architecture.md section 10.14).
function nameOf(info: Gio.FileInfo): string | null {
    try {
        return info.get_name();
    } catch {
        return null;
    }
}

// NOTE: docs/architecture.md section 10.13: a link counts as the file it points to, so the
// enumerator follows it, and only a regular file is ever opened.
function candidateOf(info: Gio.FileInfo): Candidate | null {
    const utf8Name = nameOf(info);
    const name = utf8Name ?? info.get_display_name();
    if (!isScriptName(name)) return null;
    if (info.get_file_type() !== Gio.FileType.REGULAR) return null;
    if (!info.get_attribute_boolean('access::can-execute')) return null;
    return { name, stamp: stampOf(info), utf8: utf8Name !== null };
}

async function candidates(
    folder: Gio.File,
    cancellable: Gio.Cancellable,
    keep: (candidate: Candidate) => boolean,
): Promise<Candidate[]> {
    const enumerator = await enumerate(folder, ENTRY_ATTRIBUTES, cancellable);
    try {
        let found: Candidate[] = [];
        for (;;) {
            const infos = await nextFiles(enumerator, ENTRY_BATCH, cancellable);
            if (infos.length === 0) return found;
            const more = infos
                .map(candidateOf)
                .filter((candidate) => candidate !== null)
                .filter(keep);
            // Only the first by name stay, so a folder of any size takes little memory.
            found = firstByName([...found, ...more]);
        }
    } finally {
        enumerator.close_async(GLib.PRIORITY_DEFAULT, null, null);
    }
}

function inspected(fileName: string, info: Gio.FileInfo, bytes: Uint8Array): Inspected {
    // NOTE: g_credentials_new (gio/gcredentials.c, GLib 2.90.2) holds the user of this process.
    const you = new Gio.Credentials().get_unix_user();
    const checked = checkScriptFile({
        fileName,
        bytes,
        ownedByYou: info.get_attribute_uint32('unix::uid') === you,
        mode: info.get_attribute_uint32('unix::mode'),
    });
    if ('refusal' in checked) return checked;
    const checksum = GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, bytes);
    if (checksum === null) throw new CodedError('no checksum');
    return { text: checked.text, bytes, checksum };
}

// Reads the file at `file` once. Its type and size are those of the open stream, so a file that
// is swapped or grows after the folder was listed is still held to the limits. `found` is null
// for what is no longer a regular file.
async function inspect(
    file: Gio.File,
    fileName: string,
    cancellable: Gio.Cancellable,
): Promise<{ readonly stamp: string; readonly found: Inspected | null }> {
    const stream = await openStream(file, cancellable);
    try {
        const info = await queryStreamInfo(stream, STREAM_ATTRIBUTES, cancellable);
        const stamp = stampOf(info);
        if (info.get_file_type() !== Gio.FileType.REGULAR) return { stamp, found: null };
        if (info.get_size() > SCRIPT_BYTES) return { stamp, found: { refusal: 'too-large' } };
        // One byte past the limit tells that the file grew over it.
        const bytes = await readUpTo(stream, SCRIPT_BYTES + 1, cancellable);
        return { stamp, found: inspected(fileName, info, bytes) };
    } finally {
        stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
    }
}

/** Reads the script at `file`, as `inspect` does. */
export async function readScript(
    file: Gio.File,
    fileName: string,
    cancellable: Gio.Cancellable,
): Promise<ReadScript> {
    const { stamp, found } = await inspect(file, fileName, cancellable);
    if (found === null || 'refusal' in found) return { stamp, script: null };
    const { text, checksum } = found;
    return { stamp, script: { fileName, checksum, settings: parseScriptSettings(text) } };
}

/** The bytes of a script that can be approved, read once, and what they say. */
export interface ScriptToRun extends ScriptFile {
    readonly bytes: Uint8Array;
}

/**
 * Reads the script at `fileName` of `folder` to run it (section 10.15): the checksum is that
 * of the returned bytes. Null when it cannot be approved, and `not-executable` when you may
 * not execute it. Rejects when it cannot be read.
 */
export async function readScriptToRun(
    folder: Gio.File,
    fileName: string,
    cancellable: Gio.Cancellable,
): Promise<ScriptToRun | 'not-executable' | null> {
    if ((await folderState(folder, cancellable)) !== 'ok') return null;
    cancellable.set_error_if_cancelled();
    const file = folder.get_child(fileName);
    // NOTE: docs/architecture.md section 10.13: only a regular file is ever opened, and only
    // one you may execute runs.
    const info = await queryInfo(file, 'standard::type,access::can-execute', cancellable);
    cancellable.set_error_if_cancelled();
    if (info.get_file_type() !== Gio.FileType.REGULAR) return null;
    if (!info.get_attribute_boolean('access::can-execute')) return 'not-executable';
    const { found } = await inspect(file, fileName, cancellable);
    cancellable.set_error_if_cancelled();
    if (found === null || 'refusal' in found) return null;
    const { text, bytes, checksum } = found;
    return { fileName, checksum, settings: parseScriptSettings(text), bytes };
}

/** `missing` also stands for a file in the folder's place, and `open` for one any user may write. */
export type FolderState = 'ok' | 'missing' | 'open';

function isNotFound(error: unknown): boolean {
    const code = `${GLib.quark_to_string(Gio.io_error_quark())} ${String(Gio.IOErrorEnum.NOT_FOUND)}`;
    return error instanceof CodedError && error.code === code;
}

async function folderState(folder: Gio.File, cancellable: Gio.Cancellable): Promise<FolderState> {
    let info: Gio.FileInfo;
    try {
        info = await queryInfo(folder, 'standard::type,unix::mode', cancellable);
    } catch (error: unknown) {
        if (isNotFound(error)) return 'missing';
        throw error;
    }
    if (info.get_file_type() !== Gio.FileType.DIRECTORY) return 'missing';
    return isWorldWritable(info.get_attribute_uint32('unix::mode')) ? 'open' : 'ok';
}

// The file as `known` holds it, or else as read now and added to `known`.
async function readOnce(
    folder: Gio.File,
    { name, stamp }: Candidate,
    known: ReadScripts,
    cancellable: Gio.Cancellable,
): Promise<ReadScript> {
    const before = known.get(name);
    if (before?.stamp === stamp) return before;
    const read = await readScript(folder.get_child(name), name, cancellable);
    known.set(name, read);
    return read;
}

/**
 * Reads the scripts of `folder` (docs/architecture.md section 10.13). A file in `known` with
 * the same stamp is not opened again, and each file read is added to `known` at once. Rejects
 * when `cancellable` is cancelled.
 */
export async function readScripts(
    folder: Gio.File,
    known: ReadScripts,
    cancellable: Gio.Cancellable,
): Promise<FolderRead> {
    const files: ReadScripts = new Map();
    let failed = 0;
    if ((await folderState(folder, cancellable)) !== 'ok') return { files, failed };
    for (const candidate of await candidates(folder, cancellable, ({ utf8 }) => utf8)) {
        try {
            files.set(candidate.name, await readOnce(folder, candidate, known, cancellable));
        } catch (error: unknown) {
            if (cancellable.is_cancelled()) throw error;
            failed += 1;
        }
    }
    return { files, failed };
}

/** A file as the preferences list it; `unread` for one that could not be read. */
export interface FoundScript {
    readonly fileName: string;
    readonly found: Inspected | 'unread';
}

export interface InspectedFolder {
    readonly state: FolderState;
    readonly scripts: readonly FoundScript[];
}

// A name that is not UTF-8 is refused without a read.
async function foundScript(
    folder: Gio.File,
    { name: fileName, utf8 }: Candidate,
    cancellable: Gio.Cancellable,
): Promise<FoundScript | null> {
    if (!utf8) return { fileName, found: { refusal: 'unsafe-name' } };
    try {
        const { found } = await inspect(folder.get_child(fileName), fileName, cancellable);
        return found === null ? null : { fileName, found };
    } catch (error: unknown) {
        if (cancellable.is_cancelled()) throw error;
        return { fileName, found: 'unread' };
    }
}

/**
 * Reads the scripts of `folder` for the preferences (docs/architecture.md section 10.14), or
 * the one named `only`. A name is only ever matched against the folder's listing, so a name
 * with a path in it finds nothing.
 */
export async function inspectScripts(
    folder: Gio.File,
    cancellable: Gio.Cancellable,
    only?: string,
): Promise<InspectedFolder> {
    const scripts: FoundScript[] = [];
    const state = await folderState(folder, cancellable);
    if (state !== 'ok') return { state, scripts };
    const wanted = ({ name }: Candidate): boolean => only === undefined || name === only;
    for (const candidate of await candidates(folder, cancellable, wanted)) {
        const script = await foundScript(folder, candidate, cancellable);
        if (script !== null) scripts.push(script);
    }
    return { state, scripts };
}

/** An approved name without a script to list: what is wrong with its file. */
export interface LostScript {
    readonly fileName: string;
    readonly problem: 'missing' | 'not-executable' | 'unread';
}

// Null for a file that is there and that you may execute.
async function problemOf(
    file: Gio.File,
    cancellable: Gio.Cancellable,
): Promise<LostScript['problem'] | null> {
    try {
        const info = await queryInfo(file, 'standard::type,access::can-execute', cancellable);
        // What is no regular file is no script (section 10.13).
        if (info.get_file_type() !== Gio.FileType.REGULAR) return 'missing';
        return info.get_attribute_boolean('access::can-execute') ? null : 'not-executable';
    } catch (error: unknown) {
        if (cancellable.is_cancelled()) throw error;
        return isNotFound(error) ? 'missing' : 'unread';
    }
}

/**
 * The names of `fileNames`, in their order by name, whose file in `folder` is missing, cannot
 * be checked or may not be executed (docs/architecture.md section 10.14).
 */
export async function lostScripts(
    folder: Gio.File,
    fileNames: readonly string[],
    cancellable: Gio.Cancellable,
): Promise<LostScript[]> {
    const lost: LostScript[] = [];
    for (const fileName of fileNames.toSorted()) {
        const problem = await problemOf(folder.get_child(fileName), cancellable);
        if (problem !== null) lost.push({ fileName, problem });
    }
    return lost;
}
