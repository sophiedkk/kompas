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
    type CheckedFile,
    checkScriptFile,
    firstByName,
    isScriptName,
    isWorldWritable,
    parseScriptSettings,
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
    readonly name: string;
    readonly stamp: string;
}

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
    const name = nameOf(info);
    if (name === null || !isScriptName(name)) return null;
    if (info.get_file_type() !== Gio.FileType.REGULAR) return null;
    if (!info.get_attribute_boolean('access::can-execute')) return null;
    return { name, stamp: stampOf(info) };
}

async function candidates(folder: Gio.File, cancellable: Gio.Cancellable): Promise<Candidate[]> {
    const enumerator = await enumerate(folder, ENTRY_ATTRIBUTES, cancellable);
    try {
        let found: Candidate[] = [];
        for (;;) {
            const infos = await nextFiles(enumerator, ENTRY_BATCH, cancellable);
            if (infos.length === 0) return found;
            const more = infos.map(candidateOf).filter((candidate) => candidate !== null);
            // Only the first by name stay, so a folder of any size takes little memory.
            found = firstByName([...found, ...more]);
        }
    } finally {
        enumerator.close_async(GLib.PRIORITY_DEFAULT, null, null);
    }
}

// The checks of section 10.14 on the bytes of the open file `info` answered for.
function check(fileName: string, info: Gio.FileInfo, bytes: Uint8Array): CheckedFile {
    // NOTE: g_credentials_new (gio/gcredentials.c, GLib 2.90.2) holds the user of this process.
    const you = new Gio.Credentials().get_unix_user();
    return checkScriptFile({
        fileName,
        bytes,
        ownedByYou: info.get_attribute_uint32('unix::uid') === you,
        mode: info.get_attribute_uint32('unix::mode'),
    });
}

function checksumOf(bytes: Uint8Array): string {
    const checksum = GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, bytes);
    if (checksum === null) throw new CodedError('no checksum');
    return checksum;
}

function scriptOf(fileName: string, info: Gio.FileInfo, bytes: Uint8Array): ScriptFile | null {
    const checked = check(fileName, info, bytes);
    if ('refusal' in checked) return null;
    return { fileName, checksum: checksumOf(bytes), settings: parseScriptSettings(checked.text) };
}

// The stamp, type and size of the open file, and its bytes, or null when it is no regular
// file or over the limit. One byte past the limit tells that the file grew over it.
async function readFile(
    file: Gio.File,
    cancellable: Gio.Cancellable,
): Promise<{ readonly info: Gio.FileInfo; readonly bytes: Uint8Array | null }> {
    const stream = await openStream(file, cancellable);
    try {
        const info = await queryStreamInfo(stream, STREAM_ATTRIBUTES, cancellable);
        if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > SCRIPT_BYTES)
            return { info, bytes: null };
        return { info, bytes: await readUpTo(stream, SCRIPT_BYTES + 1, cancellable) };
    } finally {
        stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
    }
}

/** The bytes of a script that can be approved, read once, and what they say. */
export interface ScriptToRun extends ScriptFile {
    readonly bytes: Uint8Array;
}

/**
 * Reads the script at `fileName` of `folder` to run it (section 10.15): the checksum is that
 * of the returned bytes. Null when it cannot be approved. Rejects when it cannot be read.
 */
export async function readScriptToRun(
    folder: Gio.File,
    fileName: string,
    cancellable: Gio.Cancellable,
): Promise<ScriptToRun | null> {
    if (!(await isSafeFolder(folder, cancellable))) return null;
    cancellable.set_error_if_cancelled();
    const file = folder.get_child(fileName);
    // NOTE: docs/architecture.md section 10.13: only a regular file is ever opened.
    const type = await queryInfo(file, 'standard::type', cancellable);
    cancellable.set_error_if_cancelled();
    if (type.get_file_type() !== Gio.FileType.REGULAR) return null;
    const { info, bytes } = await readFile(file, cancellable);
    cancellable.set_error_if_cancelled();
    if (bytes === null) return null;
    const script = scriptOf(fileName, info, bytes);
    return script === null ? null : { ...script, bytes };
}

/**
 * Reads the script at `file`. Its type and size are those of the open stream, so a file that
 * is swapped or grows after the folder was listed is still held to the limits.
 */
export async function readScript(
    file: Gio.File,
    fileName: string,
    cancellable: Gio.Cancellable,
): Promise<ReadScript> {
    const { info, bytes } = await readFile(file, cancellable);
    return {
        stamp: stampOf(info),
        script: bytes === null ? null : scriptOf(fileName, info, bytes),
    };
}

// False when the folder is missing, is no folder or is open to every user.
async function isSafeFolder(folder: Gio.File, cancellable: Gio.Cancellable): Promise<boolean> {
    let info: Gio.FileInfo;
    try {
        info = await queryInfo(folder, 'standard::type,unix::mode', cancellable);
    } catch (error: unknown) {
        const missing = `${GLib.quark_to_string(Gio.io_error_quark())} ${String(Gio.IOErrorEnum.NOT_FOUND)}`;
        if (error instanceof CodedError && error.code === missing) return false;
        throw error;
    }
    if (info.get_file_type() !== Gio.FileType.DIRECTORY) return false;
    return !isWorldWritable(info.get_attribute_uint32('unix::mode'));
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
    if (!(await isSafeFolder(folder, cancellable))) return { files, failed };
    for (const candidate of await candidates(folder, cancellable)) {
        try {
            files.set(candidate.name, await readOnce(folder, candidate, known, cancellable));
        } catch (error: unknown) {
            if (cancellable.is_cancelled()) throw error;
            failed += 1;
        }
    }
    return { files, failed };
}
