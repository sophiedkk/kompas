// The private copy a script runs from (docs/architecture.md section 10.15). It imports no
// shell module, so scripts/test-systemd.fish runs it in plain gjs.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { CodedError } from './error-code.js';
import { copyName } from './lib/script-run.js';

const FOLDER_MODE = 0o700;

/** A folder made for one run, and the copy in it. */
export interface ScriptCopy {
    readonly folder: string;
    readonly copy: string;
}

/** What a copy is made from: the bytes whose checksum matched, and where they go. */
export interface CopyParts {
    readonly runtimeDir: string;
    readonly runId: string;
    readonly fileName: string;
    readonly bytes: Uint8Array;
}

/** The folder that holds the copies. */
export function copiesFolder(runtimeDir: string): string {
    return GLib.build_filenamev([runtimeDir, 'kompas']);
}

// A mode that does not depend on the umask.
function setMode(file: Gio.File, mode: number): void {
    file.set_attribute_uint32('unix::mode', mode, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
}

// The folder of the copies, which only you can open, and which is no link to another place.
function privateParent(path: string): void {
    GLib.mkdir_with_parents(path, FOLDER_MODE);
    const parent = Gio.File.new_for_path(path);
    const info = parent.query_info(
        'standard::type,unix::uid',
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
        null,
    );
    const you = new Gio.Credentials().get_unix_user();
    if (
        info.get_file_type() !== Gio.FileType.DIRECTORY ||
        info.get_attribute_uint32('unix::uid') !== you
    )
        throw new CodedError('the folder of the copies is not yours');
    setMode(parent, FOLDER_MODE);
}

function writeClosed(file: Gio.File, bytes: Uint8Array): void {
    // NOTE: g_file_create (https://docs.gtk.org/gio/method.File.create.html) fails when the
    // file exists, and PRIVATE gives it mode 0600, so nothing can run it before it is whole.
    const stream = file.create(Gio.FileCreateFlags.PRIVATE, null);
    try {
        stream.write_all(bytes, null);
    } finally {
        stream.close(null);
    }
}

/**
 * Writes `bytes` to a new folder that only you can open, and makes the closed file
 * executable. Synchronous, so no `disable()` can fall in between.
 */
// NOTE: $XDG_RUNTIME_DIR is a local file system of your own (XDG Base Directory
// Specification), and a script holds at most 64 KiB, so these writes do not block the shell.
export function makeCopy({ runtimeDir, runId, fileName, bytes }: CopyParts): ScriptCopy {
    const parent = copiesFolder(runtimeDir);
    privateParent(parent);
    const folder = GLib.build_filenamev([parent, runId]);
    const directory = Gio.File.new_for_path(folder);
    // NOTE: g_file_make_directory fails when the name is taken, also by a link.
    directory.make_directory(null);
    const copy = GLib.build_filenamev([folder, copyName(fileName)]);
    try {
        setMode(directory, FOLDER_MODE);
        const file = Gio.File.new_for_path(copy);
        writeClosed(file, bytes);
        setMode(file, FOLDER_MODE);
    } catch (error: unknown) {
        removeCopy(folder);
        throw error;
    }
    return { folder, copy };
}

/** Removes a folder of a copy with all in it. Nothing waits for it. */
export function removeCopy(folder: string): void {
    // A script can leave files beside its copy, and rm takes a whole tree.
    Gio.Subprocess.new(['/usr/bin/rm', '-rf', '--', folder], Gio.SubprocessFlags.STDERR_SILENCE);
}
