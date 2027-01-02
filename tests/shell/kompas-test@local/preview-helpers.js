// The preview pane and the files it shows, for checks (docs/architecture.md section 13.2).

import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop?version=4.0';

import { FILES_PROVIDER, PREVIEW, PREVIEW_DIR, previewName, providerResultId } from './fake-providers.js';
import { childNamed, findActor, rowFor, selectResult, tapKey, waitFor } from './helpers.js';

export const THUMB_WIDTH = 256;

export const THUMB_HEIGHT = 128;

export function resultId(uri) {
    return providerResultId(FILES_PROVIDER, uri);
}

export function mtime(path) {
    const info = Gio.File.new_for_path(path).query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null);
    return info.get_modification_date_time().to_unix();
}

export function thumbnailPath(uri) {
    const folder = GLib.build_filenamev([GLib.get_user_cache_dir(), 'thumbnails', 'large']);
    GLib.mkdir_with_parents(folder, 0o700);
    return GLib.build_filenamev([folder, `${GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, uri, -1)}.png`]);
}

export function picture(colour, width, height) {
    const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, width, height);
    pixbuf.fill(colour);
    return pixbuf;
}

// The freedesktop thumbnail spec: <md5 of the URI>.png with Thumb::URI and Thumb::MTime.
export function writeThumbnail(uri, path, stale, width = THUMB_WIDTH, height = THUMB_HEIGHT) {
    const stamp = mtime(path) - (stale ? 100 : 0);
    picture(0x3584e4ff, width, height).savev(
        thumbnailPath(uri),
        'png',
        ['tEXt::Thumb::URI', 'tEXt::Thumb::MTime'],
        [uri, String(stamp)],
    );
}

// Cuts the PNG before its pixels: GIO still reads the keys and calls it valid, and it cannot
// be decoded.
function breakThumbnail(uri) {
    const path = thumbnailPath(uri);
    const [, bytes] = GLib.file_get_contents(path);
    const idat = bytes.findIndex((_value, at) => String.fromCharCode(...bytes.slice(at, at + 4)) === 'IDAT');
    GLib.file_set_contents(path, bytes.slice(0, idat - 4));
}

let written = false;

// Writes the invented files once; the folder and the remote URI need no file.
export function writeFixtures() {
    if (written) return;
    written = true;
    GLib.mkdir_with_parents(PREVIEW_DIR, 0o700);
    const [folder] = GLib.filename_from_uri(PREVIEW.folder);
    GLib.mkdir_with_parents(folder, 0o700);
    for (const uri of [PREVIEW.thumbed, PREVIEW.outdated, PREVIEW.broken]) {
        const [path] = GLib.filename_from_uri(uri);
        picture(0x26a269ff, 40, 20).savev(path, 'png', [], []);
        writeThumbnail(uri, path, uri === PREVIEW.outdated);
    }
    breakThumbnail(PREVIEW.broken);
    const [plain] = GLib.filename_from_uri(PREVIEW.plain);
    GLib.file_set_contents(plain, 'Invented shopping list\n');
}

export function pane() {
    return findActor('kompas-preview');
}

export function paneName() {
    return childNamed(pane(), 'kompas-preview-name').text;
}

export function details() {
    return childNamed(pane(), 'kompas-preview-details').text;
}

export function image() {
    return childNamed(pane(), 'kompas-preview-image');
}

export function paneIcon() {
    return childNamed(pane(), 'kompas-preview-icon');
}

// get_width() gives the preferred width while an actor waits for its layout. A hidden one, such
// as the list without results, gets none.
export function laidOut() {
    const actors = [findActor('kompas-box'), findActor('kompas-results'), pane()];
    return actors.every((actor) => !actor.mapped || actor.has_allocation());
}

export async function openPane(keyboard) {
    tapKey(keyboard, Clutter.KEY_F9);
    await waitFor('the pane to open', () => pane().visible && laidOut());
}

export async function waitForRows(target, ids) {
    await waitFor('every provider to answer', () => !target.searching);
    await waitFor('the rows to be laid out', () => ids.every((id) => rowFor(target, id).has_allocation()));
}

// Replaces methods of the thumbnail factory while `body` runs, so no check starts a
// thumbnailer: they need Bubblewrap, which a CI container may not allow.
export async function withFactory(methods, body) {
    const proto = GnomeDesktop.DesktopThumbnailFactory.prototype;
    const originals = Object.keys(methods).map((name) => [name, Object.hasOwn(proto, name), proto[name]]);
    Object.assign(proto, methods);
    try {
        await body();
    } finally {
        for (const [name, own, original] of originals) {
            if (own) proto[name] = original;
            else delete proto[name];
        }
    }
}

export async function select(keyboard, target, uri, name) {
    await selectResult(keyboard, target, resultId(uri));
    await waitFor(`the pane to show ${name}`, () => paneName() === previewName(uri));
}

// Holds the answer of every read of a preview file until release() runs it, and counts them.
export async function withHeldReads(body, hold = true) {
    const proto = Object.getPrototypeOf(Gio.File.new_for_path('/'));
    const own = Object.hasOwn(proto, 'query_info_async');
    const original = proto.query_info_async;
    const reads = [];
    proto.query_info_async = function (attributes, flags, priority, cancellable, callback) {
        if (!(this.get_uri() ?? '').includes('kompas-preview')) {
            original.call(this, attributes, flags, priority, cancellable, callback);
            return;
        }
        const read = { uri: this.get_uri(), cancellable, release: null };
        reads.push(read);
        original.call(this, attributes, flags, priority, cancellable, (source, result) => {
            if (hold) read.release = () => callback(source, result);
            else callback(source, result);
        });
    };
    try {
        await body(reads);
    } finally {
        if (own) proto.query_info_async = original;
        else delete proto.query_info_async;
        for (const read of reads) read.release?.();
    }
}
