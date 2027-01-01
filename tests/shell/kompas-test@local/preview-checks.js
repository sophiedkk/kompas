// Checks for the preview pane of docs/architecture.md section 5.9. The files and thumbnails are
// invented and written in the throwaway home and cache.

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop?version=4.0';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    HISTORY_PATH,
    KOMPAS_UUID,
    WEB_ID,
    assert,
    childNamed,
    click,
    findActor,
    findActors,
    kompas,
    kompasActors,
    kompasLogLines,
    logLines,
    moveToCentre,
    popup,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    setHighContrast,
    settings,
    tapKey,
    sendKey,
    waitFor,
    waitForState,
    withEmptyState,
    withKeyboard,
    withOpenPopup,
    withPointer,
    withSetting,
} from './helpers.js';
import {
    FILES_PROVIDER,
    FOLDER_TERM,
    PICTURE_TERM,
    PREVIEW,
    PREVIEW_DIR,
    previewName,
    providerResultId,
    testProviders,
    withProviderQuery,
} from './fake-providers.js';

const THUMB_WIDTH = 256;
const THUMB_HEIGHT = 128;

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
function writeThumbnail(uri, path, stale, width = THUMB_WIDTH, height = THUMB_HEIGHT) {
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

// Sends F9 and then Down: keys arrive in order, so once Down took effect F9 was handled.
async function assertF9Ignored(keyboard, what) {
    tapKey(keyboard, Clutter.KEY_F9);
    const row = selectedRow();
    tapKey(keyboard, Clutter.KEY_Down);
    await waitFor(`Down after ${what}`, () => selectedRow() !== row);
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

// Opens the popup on the preview files, with the pane closed and no thumbnailer.
function withPictureQueryClosed(body) {
    writeFixtures();
    return withFactory({ can_thumbnail: () => false }, () =>
        withProviderQuery(PICTURE_TERM, async (target) => {
            await searchFor(target, PICTURE_TERM, resultId(PREVIEW.missing));
            await waitForRows(target, [resultId(PREVIEW.thumbed)]);
            await waitFor('the popup to be laid out', laidOut);
            await withKeyboard((keyboard) => body(target, keyboard));
        }),
    );
}

// The same with `lighthouse.png` selected and the pane open.
function withPictureQuery(body) {
    return withPictureQueryClosed(async (target, keyboard) => {
        await selectResult(keyboard, target, resultId(PREVIEW.thumbed));
        await openPane(keyboard);
        await body(target, keyboard);
    });
}

export async function select(keyboard, target, uri, name) {
    await selectResult(keyboard, target, resultId(uri));
    await waitFor(`the pane to show ${name}`, () => paneName() === previewName(uri));
}

function expectedFolder() {
    return `\u2068~/kompas-preview\u2069`;
}

function expectedDate(path) {
    return GLib.DateTime.new_from_unix_local(mtime(path)).format('%c');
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

export async function held(reads, count) {
    await waitFor(`${count} reads to be held`, () => reads.length === count && reads.every((read) => read.release !== null));
}

// Waits `milliseconds` for something that must not happen; the pane reads after 100 ms of rest.
export function waitOut(milliseconds) {
    const end = GLib.get_monotonic_time() + milliseconds * 1000;
    return waitFor(`${milliseconds} ms to pass`, () => GLib.get_monotonic_time() > end);
}

const boxOuterWidth = () => findActor('kompas-box').get_width();
const listWidth = () => findActor('kompas-results').get_width();

// Section 5.9: F9 opens and closes the pane, the box grows by 21em while the list keeps its
// width, and every opening of the popup starts with the pane closed.
async function previewToggle() {
    await withPictureQueryClosed(async (target, keyboard) => {
        const [box, list] = [boxOuterWidth(), listWidth()];
        const em = pane().get_theme_node().get_length('width') / 20;
        await openPane(keyboard);
        await waitFor('the box to grow by 21em', () => Math.abs(boxOuterWidth() - box - 21 * em) <= 1.5);
        await waitFor(`the list to keep its width of ${list}`, () => Math.abs(listWidth() - list) <= 1.5);
        tapKey(keyboard, Clutter.KEY_F9);
        await waitFor('the pane to close', () => !pane().visible && Math.abs(boxOuterWidth() - box) <= 1);
        await openPane(keyboard);
        target.close();
        target.open();
        await waitFor('the popup to reopen', () => target.isOpen);
        assert(!pane().visible, 'the pane is open again on a new opening');
    });
}

// Section 5.9: the pane follows the selection of the keys and of the pointer.
async function previewFollows() {
    await withPictureQuery(async (target, keyboard) => {
        await select(keyboard, target, PREVIEW.plain, 'the plain file');
        await select(keyboard, target, PREVIEW.thumbed, 'the thumbnail file');
        await withPointer(async (pointer) => {
            await moveToCentre(pointer, rowFor(target, resultId(PREVIEW.outdated)));
            await waitFor('the hover to move the pane', () => paneName() === previewName(PREVIEW.outdated));
        });
    });
}

// Section 5.9: a thumbnail smaller than its place keeps its size.
async function previewSmallThumbnail() {
    const [path] = GLib.filename_from_uri(PREVIEW.plain);
    writeThumbnail(PREVIEW.plain, path, false, 16, 8);
    try {
        await withPictureQuery(async (target, keyboard) => {
            await select(keyboard, target, PREVIEW.plain, 'the small one');
            await waitFor('the small thumbnail', () => image()?.has_allocation() && paneName() === previewName(PREVIEW.plain));
            const [width, height] = image().get_size();
            assert(width === 16 && height === 8, `the 16x8 thumbnail is ${width}x${height}`);
        });
    } finally {
        GLib.unlink(thumbnailPath(PREVIEW.plain));
    }
}

// Section 5.9: a file shows its thumbnail in its own proportions, or its icon without a valid
// one, with type, size, date and folder.
async function previewFiles() {
    const lines = (uri) => {
        const [path] = GLib.filename_from_uri(uri);
        const info = Gio.File.new_for_path(path).query_info('standard::size,standard::fast-content-type', Gio.FileQueryInfoFlags.NONE, null);
        return [
            Gio.content_type_get_description(info.get_attribute_string('standard::fast-content-type')),
            GLib.format_size(info.get_size()),
            expectedDate(path),
            expectedFolder(),
        ].join('\n');
    };
    const broken = () => logLines('[Kompas]', 'the thumbnail failed', '-quark ');
    const before = broken();
    await withPictureQuery(async (target, keyboard) => {
        await waitFor('the thumbnail', () => image() !== null && image().has_allocation());
        assert(details() === lines(PREVIEW.thumbed), `details are ${JSON.stringify(details())}`);
        assert(!paneIcon().visible, 'the icon shows beside the thumbnail');
        const [width, height] = image().get_size();
        const node = childNamed(pane(), 'kompas-preview-visual').get_theme_node();
        const [maxWidth, maxHeight] = [node.get_length('-kompas-thumbnail-width'), node.get_length('-kompas-thumbnail-height')];
        assert(width <= maxWidth + 1 && height <= maxHeight + 1, `the thumbnail is ${width}x${height}, over ${maxWidth}x${maxHeight}`);
        assert(Math.abs(width / height - THUMB_WIDTH / THUMB_HEIGHT) < 0.03, `the thumbnail is ${width}x${height}, not 2:1`);

        await select(keyboard, target, PREVIEW.plain, 'the plain file');
        assert(image() === null && paneIcon().visible, 'the pane keeps the previous thumbnail');
        await waitFor('the plain details', () => details() === lines(PREVIEW.plain));
        const text = childNamed(pane(), 'kompas-preview-text');
        await waitFor('the lines of the text file', () => text.visible);
        assert(text.text === 'Invented shopping list', `the text is ${JSON.stringify(text.text)}`);
        assert(image() === null && !paneIcon().visible, 'the icon shows beside the text');

        await select(keyboard, target, PREVIEW.outdated, 'the outdated one');
        await waitFor('the details', () => details() === lines(PREVIEW.outdated));
        assert(image() === null && paneIcon().visible, 'an outdated thumbnail shows');

        await select(keyboard, target, PREVIEW.broken, 'the broken one');
        await waitFor('the failure to be logged', () => broken() > before);
        assert(image() === null && paneIcon().visible, 'the broken thumbnail replaced the icon');
        assert(details() === lines(PREVIEW.broken), `details are ${JSON.stringify(details())}`);
        assert(logLines('broken.png') === 0, 'a log line names the file');
    });
}

// Section 5.9: a file that is gone keeps the icon and name, says so, and logs a code only.
async function previewMissingFile() {
    // G_IO_ERROR_NOT_FOUND is code 1 (gioenums.h).
    const failed = () => kompasLogLines('reading the file failed: g-io-error-quark 1');
    const before = failed();
    await withPictureQuery(async (target, keyboard) => {
        await select(keyboard, target, PREVIEW.missing, 'the missing file');
        await waitFor('the message', () => details() === 'File not available');
        assert(paneIcon().visible && image() === null, 'the icon is gone');
        assert(failed() === before + 1, `${failed() - before} failures were logged`);
        assert(logLines('gone.txt') === 0, 'a log line names the file');
    });
}

// Section 5.9: a folder has no size; a result that is no local file, and any other result,
// shows its icon, name and line 2, and no file is read.
async function previewOtherResults() {
    writeFixtures();
    await withHeldReads(async (reads) => {
        await withProviderQuery(FOLDER_TERM, async (target) => {
            await searchFor(target, FOLDER_TERM, resultId(PREVIEW.remote));
            await waitForRows(target, [resultId(PREVIEW.folder), resultId(PREVIEW.remote)]);
            await withKeyboard(async (keyboard) => {
                await selectResult(keyboard, target, resultId(PREVIEW.folder));
                await openPane(keyboard);
                await waitFor('the folder details', () => details() !== '');
                const [path] = GLib.filename_from_uri(PREVIEW.folder);
                await waitFor('the folder to be counted', () => details().includes('0 items'));
                const expected = [Gio.content_type_get_description('inode/directory'), '0 items', expectedDate(path), expectedFolder()];
                assert(details() === expected.join('\n'), `a folder shows ${JSON.stringify(details())}`);
                const before = reads.length;

                await select(keyboard, target, PREVIEW.remote, 'the remote file');
                assert(details() === 'Invented provider result', `an sftp result shows ${JSON.stringify(details())}`);
                await selectResult(keyboard, target, WEB_ID);
                await waitFor('the web search', () => paneName().includes(FOLDER_TERM));
                assert(details() === '' || !details().includes('\n'), `the web row shows ${JSON.stringify(details())}`);
                await waitOut(300);
                assert(reads.length === before, `${reads.length - before} files were read for results without a preview`);
            });
        });
    }, false);
}

// Section 5.9: with no row selected the pane shows nothing and keeps its width.
async function previewNoSelection() {
    await withEmptyState('nothing', () =>
        withOpenPopup(async (target) => {
            await withKeyboard(async (keyboard) => {
                await openPane(keyboard);
                assert(target.resultIds.length === 0, `the empty state lists ${target.resultIds.join()}`);
                await waitFor('the pane to be laid out', () => pane().has_allocation());
                const em = pane().get_theme_node().get_length('width') / 20;
                assert(Math.abs(pane().get_width() - 20 * em) <= 1.5, `the pane is ${pane().get_width()} px wide`);
                assert(paneName() === '' && details() === '' && !paneIcon().visible, 'the pane shows something without a row');
                const box = findActor('kompas-box').get_transformed_extents();
                const own = pane().get_transformed_extents();
                assert(own.get_x() + own.get_width() / 2 > box.get_x() + box.get_width() / 2, 'the pane moved to the start side');
            });
        }),
    );
}

export function actionLabels() {
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label').text);
}

async function actionList(keyboard) {
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor('the action list', () => actionLabels().length > 0);
}

async function runLabel(keyboard, label) {
    const at = actionLabels().indexOf(label);
    assert(at !== -1, `no ${label} in [${actionLabels().join(', ')}]`);
    for (let step = 0; step < at; step++) tapKey(keyboard, Clutter.KEY_Down);
    await waitFor(`${label} to be selected`, () => findActors('kompas-action-row')[at].has_style_pseudo_class('selected'));
    tapKey(keyboard, Clutter.KEY_Return);
}

function historyText() {
    const [, bytes] = GLib.file_get_contents(HISTORY_PATH);
    return new TextDecoder().decode(bytes);
}

// Section 5.9 and section 7.1: the action list shows the listed result, Show Preview opens the pane
// from the popup alone and returns to the results, and it records no pick.
async function previewAction() {
    await withPictureQueryClosed(async (target, keyboard) => {
        await selectResult(keyboard, target, resultId(PREVIEW.thumbed));
        await actionList(keyboard);
        assert(actionLabels().join(', ') === 'Open, Show in Files, Copy Path, Show Preview, Search in Kompas Files', actionLabels().join(', '));
        await runLabel(keyboard, 'Show Preview');
        await waitFor('the results again', () => actionLabels().length === 0);
        assert(target.isOpen && pane().visible, 'the action closed the popup or opened no pane');
        assert(selectedRow() === target.resultIds.indexOf(resultId(PREVIEW.thumbed)), 'the selection moved');
        assert(testProviders.files.activated.length === 0, 'the action called ActivateResult');

        await actionList(keyboard);
        assert(paneName() === previewName(PREVIEW.thumbed), `the action list shows ${paneName()}`);
        assert(actionLabels().at(-2) === 'Hide Preview', actionLabels().join(', '));
        tapKey(keyboard, Clutter.KEY_F9);
        await waitFor('F9 to relabel the row', () => actionLabels().at(-2) === 'Show Preview' && !pane().visible);
        tapKey(keyboard, Clutter.KEY_F9);
        await waitFor('F9 to relabel it again', () => actionLabels().at(-2) === 'Hide Preview' && pane().visible);
        tapKey(keyboard, Clutter.KEY_Down);
        assert(paneName() === previewName(PREVIEW.thumbed), 'an action row moved the pane');
        await withPointer(async (pointer) => {
            await moveToCentre(pointer, findActors('kompas-action-row').at(-2));
            click(pointer);
            await waitFor('a click on Hide Preview', () => actionLabels().length === 0 && !pane().visible);
        });
        assert(target.isOpen, 'the click closed the popup');

        // A later pick writes the history, so a pick of the preview action would be in it.
        await selectResult(keyboard, target, resultId(PREVIEW.plain));
        await actionList(keyboard);
        await runLabel(keyboard, 'Copy Path');
        await waitFor('the pick to be saved', () => {
            try {
                return historyText().includes(PREVIEW.plain);
            } catch {
                return false;
            }
        });
        assert(!historyText().includes(PREVIEW.thumbed), 'the preview action recorded a pick');
    });
}

// Section 5.9: an answer for an earlier selection is dropped.
async function previewLateAnswer() {
    await withHeldReads(async (reads) => {
        await withPictureQuery(async (target, keyboard) => {
            await held(reads, 1);
            await select(keyboard, target, PREVIEW.plain, 'the plain file');
            await held(reads, 2);
            reads[0].release();
            reads[0].release = () => {};
            await waitOut(100);
            assert(details() === '', `the pane shows the first answer: ${JSON.stringify(details())}`);
            assert(image() === null, 'the first file\'s thumbnail shows');
            reads[1].release();
            await waitFor('the second answer', () => details().includes('kompas-preview'));
            assert(paneName() === previewName(PREVIEW.plain), paneName());
        });
    });
}

// Section 5.9: a new search that keeps the selected id keeps the content without a new read.
async function previewSameId() {
    await withHeldReads(async (reads) => {
        await withPictureQuery(async (target, keyboard) => {
            // The top row stays selected through a new search, whatever history ranks first.
            await selectResult(keyboard, target, target.resultIds[0]);
            const id = target.resultIds[0];
            const name = previewName(id.slice(resultId('').length));
            await waitFor('the top file to be read', () => paneName() === name && details().includes('kompas-preview'));
            await waitOut(300);
            const [shown, count] = [details(), reads.length];
            const row = rowFor(target, id);
            target.setQuery(`${PICTURE_TERM} `);
            await waitFor('the rows to be made again', () => rowFor(target, id) !== row);
            assert(target.resultIds[selectedRow()] === id, 'the new search moved the selection');
            assert(details() === shown, `the content was cleared: ${JSON.stringify(details())}`);
            await waitOut(300);
            assert(reads.length === count, `the file was read ${reads.length - count} times again`);
        });
    }, false);
}

function assertReadsCancelled(reads, by) {
    const live = reads.filter((read) => !read.cancellable.is_cancelled()).length;
    assert(reads.length > 0 && live === 0, `${by} left ${live} of ${reads.length} reads running`);
}

// Section 4.2 and section 5.9: closing the pane or the popup, and disable(), drop the wait and reads.
async function previewClose() {
    await withHeldReads(async (reads) => {
        await withPictureQuery(async (target, keyboard) => {
            await held(reads, 1);
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('the pane to close', () => !pane().visible);
            assertReadsCancelled(reads, 'closing the pane');
            const before = reads.length;
            await waitOut(300);
            assert(reads.length === before, 'closing the pane left the wait running');
            await openPane(keyboard);
            await held(reads, before + 1);
            assert(!reads[before].cancellable.is_cancelled(), 'the read was cancelled while the pane showed');
            target.close();
            assert(!pane().visible, 'the closed popup keeps the pane open');
            assertReadsCancelled(reads, 'closing the popup');
            reads[before].release();
        });
    });
    await withHeldReads(async (reads) => {
        await withPictureQuery(async (target, keyboard) => {
            await held(reads, 1);
            assert(!reads[0].cancellable.is_cancelled(), 'the read was cancelled while the pane showed');
            assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused');
            try {
                await waitForState('inactive', ExtensionState.INACTIVE);
                assertReadsCancelled(reads, 'disable()');
                assert(kompasActors().length === 0, `left: ${kompasActors().join('; ')}`);
                reads[0].release();
                reads[0].release = () => {};
            } finally {
                Main.extensionManager.enableExtension(KOMPAS_UUID);
                await waitFor('Kompas to be active again', () => kompas().state === ExtensionState.ACTIVE);
            }
        });
    });
    assert(popup() !== null, 'Kompas has no popup after the restart');
}

// Section 5.9: a modifier other than Caps Lock and Num Lock keeps F9 from doing anything.
async function previewModifiers() {
    await withPictureQueryClosed(async (_target, keyboard) => {
        for (const [keyval, name] of [
            [Clutter.KEY_Shift_R, 'Shift+F9'],
            [Clutter.KEY_Control_L, 'Ctrl+F9'],
            [Clutter.KEY_Alt_L, 'Alt+F9'],
            [Clutter.KEY_Super_L, 'Super+F9'],
        ]) {
            sendKey(keyboard, keyval, Clutter.KeyState.PRESSED);
            await assertF9Ignored(keyboard, name);
            sendKey(keyboard, keyval, Clutter.KeyState.RELEASED);
            assert(!pane().visible, `${name} opened the pane`);
        }
        for (const lock of [Clutter.KEY_Caps_Lock, Clutter.KEY_Num_Lock]) {
            tapKey(keyboard, lock);
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('F9 with the lock on', () => pane().visible);
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('F9 to close the pane', () => !pane().visible);
            tapKey(keyboard, lock);
        }
    });
}

function described(row) {
    const relation = row.get_accessible().ref_relation_set().get_relation_by_type(Atk.RelationType.DESCRIBED_BY);
    return (relation?.get_target() ?? []).includes(childNamed(pane(), 'kompas-preview-details').get_accessible());
}

// Section 5.9: the selected row is described by the pane's details while the pane is open.
async function previewAccessible() {
    await withPictureQuery(async (target, keyboard) => {
        const row = () => rowFor(target, resultId(PREVIEW.thumbed));
        const next = () => rowFor(target, resultId(PREVIEW.plain));
        assert(described(row()), 'the selected row is not described by the pane');
        await select(keyboard, target, PREVIEW.plain, 'the plain file');
        assert(described(next()) && !described(row()), 'the relation did not move with the selection');
        assert(!pane().can_focus, 'the pane takes key focus');
        await actionList(keyboard);
        const actions = findActors('kompas-action-row');
        assert(described(actions[0]), 'the selected action row is not described');
        tapKey(keyboard, Clutter.KEY_Escape);
        await waitFor('the results again', () => actionLabels().length === 0);
        assert(described(next()), 'the relation did not return to the result row');
        tapKey(keyboard, Clutter.KEY_F9);
        await waitFor('the pane to close', () => !pane().visible);
        assert(!described(next()), 'the closed pane still describes the row');
    });
}

// Section 5.2 and section 5.9: high contrast shows the details undimmed and the name bold.
async function previewHighContrast() {
    await setHighContrast(true);
    try {
        await withPictureQuery(async () => {
            const name = childNamed(pane(), 'kompas-preview-name');
            const text = childNamed(pane(), 'kompas-preview-details');
            await waitFor('the name to be bold', () => name.get_theme_node().get_font().get_weight() >= 700);
            assert(text.opacity === 255, `the details have opacity ${text.opacity}`);
        });
    } finally {
        await setHighContrast(false);
    }
}

// Section 5.2 and section 5.9: the box mirrors right to left, so the pane sits left of the list.
async function previewRightToLeft() {
    await withPictureQueryClosed(async (_target, keyboard) => {
        const root = findActor('kompas-popup');
        const old = root.get_text_direction();
        const x = (name) => findActor(name).get_transformed_position()[0];
        try {
            await openPane(keyboard);
            await waitFor('the pane right of the list', () => x('kompas-preview') > x('kompas-results'));
            root.set_text_direction(Clutter.TextDirection.RTL);
            await waitFor('the pane left of the list', () => x('kompas-preview') < x('kompas-results'));
        } finally {
            root.set_text_direction(old);
        }
    });
}

// Section 5.9: the box stays within 90% of the monitor, pane open or closed, also with Large Text,
// and the pane keeps its width while the list gives way.
async function previewWidthLimit() {
    const paneEm = () => pane().get_theme_node().get_length('width');
    const fits = (width) => () => boxOuterWidth() <= Math.floor(width * 0.9) + 1;
    const monitorWidth = Main.layoutManager.primaryMonitor.width;
    const iface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    await withSetting(settings(), 'popup-width', new GLib.Variant('u', 80), () =>
        withPictureQueryClosed(async (_target, keyboard) => {
            await waitFor('the closed popup within 90%', fits(monitorWidth));
            const closed = boxOuterWidth();
            assert(closed >= Math.floor(monitorWidth * 0.9) - 2, `80em gives only ${closed} px`);
            const list = listWidth();
            await openPane(keyboard);
            await waitFor('the open popup within 90%', () => fits(monitorWidth)() && pane().has_allocation());
            assert(Math.abs(pane().get_width() - paneEm()) <= 1, `the pane is ${pane().get_width()} px, wanted ${paneEm()}`);
            assert(listWidth() < list, `the list did not give way: ${listWidth()} of ${list} px`);
        }),
    );
    await withPictureQueryClosed(async (_target, keyboard) => {
        await openPane(keyboard);
        const wide = boxOuterWidth();
        const real = Main.layoutManager.primaryMonitor;
        try {
            Main.layoutManager.primaryMonitor = { x: real.x, y: real.y, width: 700, height: real.height, index: real.index };
            Main.layoutManager.emit('monitors-changed');
            await waitFor('the popup within a small monitor', fits(700));
            assert(boxOuterWidth() < wide, 'the box did not shrink');
        } finally {
            Main.layoutManager.primaryMonitor = real;
            Main.layoutManager.emit('monitors-changed');
        }
        await waitFor('the width to return', () => Math.abs(boxOuterWidth() - wide) <= 1);
    });
    await withSetting(iface, 'text-scaling-factor', new GLib.Variant('d', 1.5), () =>
        withPictureQueryClosed(async (_target, keyboard) => {
            await openPane(keyboard);
            await waitFor('Large Text within 90%', () => fits(monitorWidth)() && pane().has_allocation());
            assert(boxOuterWidth() >= Math.floor(monitorWidth * 0.9) - 2, `the limit did not apply: ${boxOuterWidth()} px`);
            assert(Math.abs(pane().get_width() - paneEm()) <= 1, `the pane is ${pane().get_width()} px, wanted ${paneEm()}`);
            const [, natural] = pane().get_preferred_height(-1);
            assert(pane().get_height() >= natural - 1, 'the pane is shorter than its content');
        }),
    );
}

// Section 5.9: a long name wraps to at most three lines.
async function previewLongName() {
    await withPictureQuery(async () => {
        const name = childNamed(pane(), 'kompas-preview-name');
        name.text = 'Invented minutes of the quokka harbour committee '.repeat(8);
        await waitFor('the name to be laid out', () => name.clutter_text.get_layout().get_line_count() === 3);
        const [, height] = name.clutter_text.get_layout().get_pixel_size();
        assert(height <= name.get_height() + 1, `three lines of ${height} px in ${name.get_height()} px`);
        assert(name.clutter_text.get_layout().is_ellipsized(), 'the cut name has no ellipsis');
    });
}

export const previewChecks = [
    ['preview-toggle', previewToggle],
    ['preview-follows', previewFollows],
    ['preview-files', previewFiles],
    ['preview-small-thumbnail', previewSmallThumbnail],
    ['preview-missing-file', previewMissingFile],
    ['preview-other-results', previewOtherResults],
    ['preview-no-selection', previewNoSelection],
    ['preview-action', previewAction],
    ['preview-late-answer', previewLateAnswer],
    ['preview-same-id', previewSameId],
    ['preview-close', previewClose],
    ['preview-modifiers', previewModifiers],
    ['preview-accessible', previewAccessible],
    ['preview-high-contrast', previewHighContrast],
    ['preview-right-to-left', previewRightToLeft],
    ['preview-width-limit', previewWidthLimit],
    ['preview-long-name', previewLongName],
];
