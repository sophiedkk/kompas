// The files whose content the preview pane shows, for checks (docs/architecture.md section 13.2).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { PREVIEW, PREVIEW_DIR } from './fake-providers.js';
import { picture, thumbnailPath } from './preview-helpers.js';

export const MADE = [PREVIEW.madeA, PREVIEW.madeB, PREVIEW.madeC, PREVIEW.madeD];

export const TEXT_LINES = [
    'Invented harbour log',
    '',
    '    07:10  the ferry Quokka leaves',
    `a long line ${'of the tide table '.repeat(20)}`,
    ...Array.from({ length: 16 }, (_, at) => `berth ${at + 5}`),
];

function pathOf(uri) {
    return GLib.filename_from_uri(uri)[0];
}

let written = false;

export function writeContent() {
    if (written) return;
    written = true;
    GLib.mkdir_with_parents(PREVIEW_DIR, 0o700);
    const write = (uri, data) => GLib.file_set_contents(pathOf(uri), data);
    GLib.mkdir_with_parents(pathOf(PREVIEW.shelf), 0o700);
    write(PREVIEW.notes, `${TEXT_LINES.join('\n')}\n`);
    write(PREVIEW.markdown, '# Invented quokka stew\n\n- two carrots\n');
    write(PREVIEW.zeros, new Uint8Array([105, 110, 0, 107, 10]));
    write(PREVIEW.latin, new Uint8Array([99, 97, 102, 233, 10]));
    write(PREVIEW.blank, ' \n\t\n\n');
    const shelf = pathOf(PREVIEW.shelf);
    for (const name of ['Zeta', 'attic']) GLib.mkdir_with_parents(`${shelf}/${name}`, 0o700);
    const files = ['Alpha', 'beta', 'charts', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliett'];
    for (const name of files) GLib.file_set_contents(`${shelf}/${name}.txt`, 'x');
    // GIO hides dot files and the names a .hidden file lists.
    GLib.file_set_contents(`${shelf}/.hidden`, 'covered.txt\n');
    GLib.file_set_contents(`${shelf}/covered.txt`, 'x');
    const crowd = pathOf(PREVIEW.crowd);
    GLib.mkdir_with_parents(crowd, 0o700);
    for (let at = 0; at <= 1000; at++) Gio.File.new_for_path(`${crowd}/${at}`).create(Gio.FileCreateFlags.NONE, null).close(null);
}

export const now = () => Math.floor(GLib.get_real_time() / 1_000_000);

export function setModified(uri, seconds) {
    Gio.File.new_for_uri(uri).set_attribute_uint64('time::modified', seconds, Gio.FileQueryInfoFlags.NONE, null);
}

export function extraLargePath(uri) {
    return thumbnailPath(uri).replace('/thumbnails/large/', '/thumbnails/x-large/');
}

export function writePictures() {
    GLib.mkdir_with_parents(PREVIEW_DIR, 0o700);
    for (const uri of MADE) {
        picture(0x26a269ff, 40, 20).savev(pathOf(uri), 'png', [], []);
        // A file changed just now is neither saved nor recorded as failed (section 5.13).
        setModified(uri, now() - 60);
        GLib.unlink(thumbnailPath(uri));
        GLib.unlink(extraLargePath(uri));
        GLib.unlink(failedPath(uri));
    }
}

export function failedPath(uri) {
    const name = `${GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, uri, -1)}.png`;
    return GLib.build_filenamev([GLib.get_user_cache_dir(), 'thumbnails', 'fail', 'gnome-thumbnail-factory', name]);
}
