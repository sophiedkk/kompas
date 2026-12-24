import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { formatTimeSpan } from 'resource:///org/gnome/shell/misc/dateUtils.js';

import { displayName, shownFolder } from '../lib/display-name.js';
import { detailLine, lastSegment } from '../lib/file-search.js';
import type { ResultMeta } from '../lib/providers.js';
import type { FileHit } from './file-index.js';
import type { IconMeta } from './provider-metas.js';

/**
 * The local path of `file`, or null when it has none. NOTE: GJS throws when a path is not UTF-8,
 * as a file name can hold any byte but `/` and NUL (docs/architecture.md section 6.5).
 */
export function localPath(file: Gio.File): string | null {
    try {
        return file.get_path();
    } catch {
        return null;
    }
}

function folderOf(file: Gio.File): string {
    const parent = file.get_parent();
    if (parent === null) return '';
    const folder = localPath(parent) ?? parent.get_parse_name();
    return shownFolder(folder, GLib.get_home_dir());
}

// NOTE: docs/architecture.md section 6.5: the index stores a missing time as 1970-01-01.
// formatTimeSpan is the shell's translated wording (js/misc/dateUtils.js, tag 51.2).
function dateOf(modified: GLib.DateTime | null): string | null {
    return modified === null || modified.to_unix() === 0 ? null : formatTimeSpan(modified);
}

// NOTE: g_content_type_guess with no data guesses from the name alone and reads no file
// (https://docs.gtk.org/gio/func.content_type_guess.html).
function iconOf(name: string, folder: boolean): Gio.Icon {
    const type = folder ? 'inode/directory' : Gio.content_type_guess(name, null)[0];
    return Gio.content_type_get_icon(type);
}

/** A hit of the index as the meta of a Files provider result, whose id is the file's URI. */
export function fileMeta(hit: FileHit): ResultMeta & IconMeta {
    const file = Gio.File.new_for_uri(hit.url);
    const name = localPath(file) === null ? lastSegment(file.get_parse_name()) : hit.name;
    return {
        id: hit.url,
        name: displayName(name),
        description: detailLine(folderOf(file), dateOf(hit.modified)),
        clipboardText: null,
        icon: iconOf(name, hit.folder),
    };
}
