// Checks for what the preview pane reads (docs/architecture.md section 5.13). The files are
// invented and written in the throwaway home, and a stand-in takes the place of GNOME's
// thumbnailers, which need Bubblewrap.

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop?version=4.0';
import St from 'gi://St';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    APP_ID,
    KOMPAS_UUID,
    WINDOW_APP_ID,
    assert,
    childNamed,
    findActors,
    kompas,
    kompasActors,
    kompasLogLines,
    logLines,
    popup,
    requireTestWindows,
    rowFor,
    searchFor,
    selectResult,
    tapKey,
    testWindow,
    waitFor,
    waitForState,
    windowCleanup,
    withKeyboard,
    withOpenPopup,
} from './helpers.js';
import { MAKE_TERM, PREVIEW, PREVIEW_DIR, SHELF_TERM, TEXT_TERM, previewName, withProviderQuery } from './fake-providers.js';
import {
    details,
    image,
    mtime,
    openPane,
    pane,
    paneIcon,
    paneName,
    picture,
    resultId,
    select,
    thumbnailPath,
    waitForRows,
    waitOut,
    withFactory,
    withHeldReads,
} from './preview-checks.js';

const MADE = [PREVIEW.madeA, PREVIEW.madeB, PREVIEW.madeC, PREVIEW.madeD];
const TEXT_LINES = [
    'Invented harbour log',
    '',
    '    07:10  the ferry Quokka leaves',
    `a long line ${'of the tide table '.repeat(20)}`,
    ...Array.from({ length: 16 }, (_, at) => `berth ${at + 5}`),
];
// Folders first, then in order without regard to case; eight of the twelve show.
const SHELF_NAMES = ['attic', 'Zeta', 'Alpha.txt', 'beta.txt', 'charts.txt', 'delta.txt', 'echo.txt', 'foxtrot.txt'];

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

const now = () => Math.floor(GLib.get_real_time() / 1_000_000);

function setModified(uri, seconds) {
    Gio.File.new_for_uri(uri).set_attribute_uint64('time::modified', seconds, Gio.FileQueryInfoFlags.NONE, null);
}

function extraLargePath(uri) {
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

function failedPath(uri) {
    const name = `${GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, uri, -1)}.png`;
    return GLib.build_filenamev([GLib.get_user_cache_dir(), 'thumbnails', 'fail', 'gnome-thumbnail-factory', name]);
}

const exists = (path) => GLib.file_test(path, GLib.FileTest.EXISTS);

function withQuery(term, uris, body) {
    return withProviderQuery(term, async (target) => {
        await searchFor(target, term, resultId(uris.at(-1)));
        await waitForRows(target, uris.map(resultId));
        await withKeyboard((keyboard) => body(target, keyboard));
    });
}

// A stand-in for the thumbnailers. Each run waits in `runs` until settle(), unless `hold` is
// false; `fails` makes it end in an error.
async function withThumbnailers({ hold = false, fails = false }, body) {
    const runs = [];
    let running = 0;
    const stand = { runs, most: 0 };
    const methods = {
        can_thumbnail(uri, _type, mtimeOf) {
            return uri.includes('/made-') && !this.has_valid_failed_thumbnail(uri, mtimeOf);
        },
        generate_thumbnail_async(uri, type, cancellable, callback) {
            stand.most = Math.max(stand.most, ++running);
            const run = { uri, type, cancellable, factory: this, done: false };
            run.settle = () => {
                if (run.done) return;
                run.done = true;
                running--;
                callback(this, run);
            };
            runs.push(run);
            if (!hold) run.settle();
        },
        generate_thumbnail_finish() {
            if (fails) throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.FAILED, 'Invented thumbnailer broke');
            return picture(0xe5a50aff, 512, 256);
        },
    };
    writePictures();
    await withFactory(methods, async () => {
        try {
            await body(stand);
        } finally {
            // A held run keeps one of the two places, so every one ends here.
            for (let at = 0; at < runs.length; at++) runs[at].settle();
        }
    });
}

function textLabel() {
    return childNamed(pane(), 'kompas-preview-text');
}

function contentsLabel() {
    return childNamed(pane(), 'kompas-preview-contents');
}

async function selectAndOpen(keyboard, target, uri) {
    await selectResult(keyboard, target, resultId(uri));
    await openPane(keyboard);
}

const isValid = (uri) =>
    Gio.File.new_for_uri(uri).query_info('thumbnail::*', Gio.FileQueryInfoFlags.NONE, null).get_attribute_boolean('thumbnail::is-valid');

// Section 5.13: a file without a thumbnail gets one, scaled to the pane, saved in the shared
// cache and not made again.
async function previewNewThumbnail() {
    await withThumbnailers({}, async ({ runs }) => {
        await withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
            await selectAndOpen(keyboard, target, PREVIEW.madeA);
            await waitFor('the new thumbnail', () => image()?.has_allocation());
            assert(runs.length === 1 && runs[0].type === 'image/png', `the runs are ${runs.map((run) => run.type)}`);
            const node = childNamed(pane(), 'kompas-preview-visual').get_theme_node();
            const [width, height] = image().get_size();
            assert(width <= node.get_length('-kompas-thumbnail-width') + 1 && height <= node.get_length('-kompas-thumbnail-height') + 1, `the picture is ${width}x${height}`);
            assert(width < 512 && Math.abs(width / height - 2) < 0.03, `the picture is ${width}x${height}, not scaled down`);
            assert(!paneIcon().visible, 'the icon shows beside the picture');
            await waitFor('the thumbnail to be saved', () => exists(thumbnailPath(PREVIEW.madeA)) && isValid(PREVIEW.madeA));
            await select(keyboard, target, PREVIEW.madeB, 'another file');
            await waitFor('its thumbnail', () => runs.length === 2 && image() !== null);
            await select(keyboard, target, PREVIEW.madeA, 'the first again');
            await waitFor('the saved thumbnail', () => image() !== null);
            assert(runs.length === 2, `${runs.length} runs for two files`);
        });
    });
}

// Section 5.13: a thumbnailer that fails leaves the icon, is recorded and is not run again.
async function previewThumbnailFailure() {
    const logged = () => kompasLogLines('the thumbnail failed: g-io-error-quark 0');
    const before = logged();
    await withThumbnailers({ fails: true }, async ({ runs }) => {
        await withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
            await selectAndOpen(keyboard, target, PREVIEW.madeA);
            await waitFor('the failure to be logged', () => logged() === before + 1);
            assert(exists(failedPath(PREVIEW.madeA)), 'the failure is not recorded');
            assert(image() === null && paneIcon().visible, 'the icon is gone');
            assert(details().includes('kompas-preview'), `the details are ${JSON.stringify(details())}`);
            await select(keyboard, target, PREVIEW.madeB, 'another file');
            await waitFor('the second run', () => runs.length === 2);
            await select(keyboard, target, PREVIEW.madeA, 'the first again');
            await waitFor('its details', () => details().includes('kompas-preview'));
            await waitOut(300);
            assert(runs.length === 2, `the failed file was tried again: ${runs.length} runs`);
            assert(logLines('made-a.png') === 0 && logLines('thumbnailer broke') === 0, 'a log line names the file or the message');
        });
    });
}

// The cancellable of the pane's last read of `uri`.
const readOf = (reads, uri) => reads.filter((read) => read.uri === uri).at(-1).cancellable;

// Section 5.13: at most two thumbnailers run, a waiting one whose selection moved on never
// starts, and an ended selection gets no picture and saves nothing.
async function previewThumbnailQueue() {
    await withThumbnailers({ hold: true }, async (stand) => {
        const { runs } = stand;
        const body = (reads) => withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
            await selectAndOpen(keyboard, target, PREVIEW.madeA);
            await waitFor('the first run', () => runs.length === 1);
            await select(keyboard, target, PREVIEW.madeB, 'the second');
            await waitFor('the second run', () => runs.length === 2);
            for (const uri of [PREVIEW.madeC, PREVIEW.madeD]) {
                await select(keyboard, target, uri, previewName(uri));
                await waitFor('its details', () => details().includes('kompas-preview'));
                await waitOut(200);
                assert(runs.length === 2, `${runs.length} thumbnailers run at once`);
            }
            assert(readOf(reads, PREVIEW.madeA).is_cancelled() && readOf(reads, PREVIEW.madeB).is_cancelled(), 'the earlier reads run on');
            runs[0].settle();
            await waitFor('a waiting run to start', () => runs.length === 3);
            assert(runs[2].uri === PREVIEW.madeD, `${previewName(runs[2].uri)} started, and it is not selected`);
            runs[1].settle();
            await waitOut(200);
            assert(image() === null, 'the picture of an earlier file shows');
            assert(!exists(thumbnailPath(PREVIEW.madeA)) && !exists(thumbnailPath(PREVIEW.madeB)), 'an ended run was saved');
            runs[2].settle();
            await waitFor('the picture of the selected file', () => image() !== null);
            assert(runs.length === 3 && stand.most === 2, `${runs.length} runs, ${stand.most} at once`);
        });
        await withHeldReads(body, false);
    });
}

// Section 4.2 and section 5.13: closing the pane, closing the popup and disable() drop a run,
// and a waiting one never starts.
async function previewThumbnailDropped() {
    await withThumbnailers({ hold: true }, async ({ runs }) => {
        const body = (reads) => withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
            await selectAndOpen(keyboard, target, PREVIEW.madeA);
            await waitFor('the first run', () => runs.length === 1);
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('the pane to close', () => !pane().visible);
            assert(readOf(reads, PREVIEW.madeA).is_cancelled(), 'closing the pane kept the read');
            runs[0].settle();
            await selectAndOpen(keyboard, target, PREVIEW.madeB);
            await waitFor('the second run', () => runs.length === 2);
            target.close();
            assert(readOf(reads, PREVIEW.madeB).is_cancelled(), 'closing the popup kept the read');
            runs[1].settle();
            await waitOut(200);
            assert(MADE.every((uri) => !exists(thumbnailPath(uri))), 'a dropped run was saved');
        });
        await withHeldReads(body, false);
        await withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
            await selectAndOpen(keyboard, target, PREVIEW.madeA);
            await waitFor('a run', () => runs.length === 3);
            await select(keyboard, target, PREVIEW.madeB, 'the second');
            await waitFor('another run', () => runs.length === 4);
            await select(keyboard, target, PREVIEW.madeC, 'the waiting one');
            await waitFor('its details', () => details().includes('kompas-preview'));
            await waitOut(200);
            assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused');
            try {
                await waitForState('inactive', ExtensionState.INACTIVE);
                assert(runs[2].cancellable.is_cancelled() && runs[3].cancellable.is_cancelled(), 'disable() kept a run wanted');
                runs[2].settle();
                runs[3].settle();
                await waitOut(200);
                assert(runs.length === 4, 'the waiting run started after disable()');
                assert(kompasActors().length === 0, `left: ${kompasActors().join('; ')}`);
                assert(MADE.every((uri) => !exists(thumbnailPath(uri)) && !exists(failedPath(uri))), 'disable() left a run to write');
            } finally {
                Main.extensionManager.enableExtension(KOMPAS_UUID);
                await waitFor('Kompas to be active again', () => kompas().state === ExtensionState.ACTIVE);
            }
        });
    });
    assert(popup() !== null, 'Kompas has no popup after the restart');
}

// Section 5.13: a text file shows its first lines in place of the icon, and a file with a NUL,
// text that is not UTF-8 or nothing to see keeps the icon.
async function previewText() {
    writeContent();
    const uris = [PREVIEW.notes, PREVIEW.markdown, PREVIEW.zeros, PREVIEW.latin, PREVIEW.blank];
    await withQuery(TEXT_TERM, uris, async (target, keyboard) => {
        await selectAndOpen(keyboard, target, PREVIEW.notes);
        await waitFor('the lines', () => textLabel().visible && textLabel().has_allocation());
        const shown = textLabel().text.split('\n').length;
        assert(shown >= 10 && shown <= 16, `${shown} lines show`);
        assert(textLabel().text === TEXT_LINES.slice(0, shown).join('\n'), `the text is ${JSON.stringify(textLabel().text)}`);
        assert(!paneIcon().visible, 'the icon shows beside the text');
        // A long line is cut off, not wrapped, and every line shows whole.
        const layout = textLabel().clutter_text.get_layout();
        assert(layout.get_line_count() === shown && layout.is_ellipsized(), `${layout.get_line_count()} lines for ${shown}`);
        const [, height] = layout.get_pixel_size();
        const room = childNamed(pane(), 'kompas-preview-visual').get_height();
        assert(height <= room + 1, `${shown} lines take ${height} px of ${room} px`);
        assert(textLabel().get_theme_node().get_font().get_family() === 'monospace', 'the text is not monospace');
        const described = rowFor(target, resultId(PREVIEW.notes)).get_accessible().ref_relation_set();
        const targets = described.get_relation_by_type(Atk.RelationType.DESCRIBED_BY).get_target();
        assert(!targets.includes(textLabel().get_accessible()), 'the text describes the row');

        await select(keyboard, target, PREVIEW.markdown, 'the Markdown file');
        await waitFor('its lines', () => textLabel().visible && textLabel().text.startsWith('# Invented quokka stew'));
        for (const uri of [PREVIEW.zeros, PREVIEW.latin, PREVIEW.blank]) {
            await select(keyboard, target, uri, previewName(uri));
            await waitFor('its details', () => details().includes('kompas-preview'));
            await waitOut(300);
            assert(!textLabel().visible && paneIcon().visible, `${previewName(uri)} shows ${JSON.stringify(textLabel().text)}`);
        }
    });
}

// Section 5.13: a folder shows its number of items without the hidden ones, and the first
// names, folders first; past 1,000 entries the count says so. The names describe the row.
async function previewFolderContents() {
    writeContent();
    await withQuery(SHELF_TERM, [PREVIEW.shelf, PREVIEW.crowd], async (target, keyboard) => {
        await selectAndOpen(keyboard, target, PREVIEW.shelf);
        await waitFor('the names', () => contentsLabel().visible);
        assert(details().split('\n')[1] === '12 items', `the details are ${JSON.stringify(details())}`);
        assert(contentsLabel().text === SHELF_NAMES.join('\n'), `the names are ${JSON.stringify(contentsLabel().text)}`);
        const relations = rowFor(target, resultId(PREVIEW.shelf)).get_accessible().ref_relation_set();
        const targets = relations.get_relation_by_type(Atk.RelationType.DESCRIBED_BY).get_target();
        assert(targets.includes(contentsLabel().get_accessible()), 'the names do not describe the row');

        await select(keyboard, target, PREVIEW.crowd, 'the full folder');
        await waitFor('the count', () => details().split('\n')[1] === 'More than 1,000 items');
        assert(contentsLabel().text.split('\n').length === 8, 'the full folder lists other than eight names');
        tapKey(keyboard, Clutter.KEY_F9);
        await waitFor('the pane to close', () => !pane().visible);
        const left = rowFor(target, resultId(PREVIEW.crowd)).get_accessible().ref_relation_set();
        const relation = left.get_relation_by_type(Atk.RelationType.DESCRIBED_BY);
        assert(!(relation?.get_target() ?? []).includes(contentsLabel().get_accessible()), 'the closed pane still describes the row');
    });
}

// Section 5.13: an app shows the number and titles of its windows, the last used first, read
// when it gets selected; an app without windows shows neither.
async function previewAppWindows() {
    const { alpha, beta } = await requireTestWindows();
    try {
        // A window that shows late takes the focus, so both are on screen before the check's own.
        await waitFor('both windows to show', () => [alpha, beta].every((window) => window.get_compositor_private()?.visible));
        // NOTE: meta_display_get_tab_list (src/core/display.c, Mutter 51.0) sorts by user time,
        // so each window gets a later one; without input the current time can repeat.
        for (const window of [alpha, beta]) {
            const after = Math.max(alpha.get_user_time(), beta.get_user_time());
            await waitFor('a later time', () => global.display.get_current_time_roundtrip() > after);
            window.activate(global.display.get_current_time_roundtrip());
            await waitFor('the window to have focus', () => global.display.focus_window === window && window.get_user_time() > after);
        }
        await withOpenPopup(async (target) => {
            await searchFor(target, 'Kompas Window App', WINDOW_APP_ID);
            await withKeyboard(async (keyboard) => {
                await selectResult(keyboard, target, WINDOW_APP_ID);
                await openPane(keyboard);
                const lines = () => details().split('\n');
                assert(lines().at(-1) === '2 open windows', `the details are ${JSON.stringify(details())}`);
                const titles = `${beta.get_title()}\n${alpha.get_title()}`;
                assert(contentsLabel().visible && contentsLabel().text === titles, `the titles are ${JSON.stringify(contentsLabel().text)}`);
                alpha.delete(global.get_current_time());
                await waitFor('the window to close', () => testWindow('Kompas Window Alpha') === null);
                // The action list and back makes the rows again with the app still selected.
                const row = rowFor(target, WINDOW_APP_ID);
                tapKey(keyboard, Clutter.KEY_Tab);
                await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
                tapKey(keyboard, Clutter.KEY_Escape);
                await waitFor('the rows to be made again', () => findActors('kompas-action-row').length === 0 && rowFor(target, WINDOW_APP_ID) !== row);
                assert(contentsLabel().text === titles && lines().at(-1) === '2 open windows', 'the titles changed while the app stayed selected');
                tapKey(keyboard, Clutter.KEY_F9);
                await waitFor('the pane to close', () => !pane().visible);
                await openPane(keyboard);
                assert(lines().at(-1) === '1 open window' && contentsLabel().text === beta.get_title(), JSON.stringify([details(), contentsLabel().text]));
                target.setQuery('Kompas Test App');
                await searchFor(target, 'Kompas Test App', APP_ID);
                await selectResult(keyboard, target, APP_ID);
                await waitFor('the other app', () => paneName() === 'Kompas Test App');
                assert(!contentsLabel().visible && !details().includes('window'), `a stopped app shows ${JSON.stringify([details(), contentsLabel().text])}`);
            });
        });
    } finally {
        await windowCleanup();
    }
}

// Selects `uri` and waits until the pane has asked for its thumbnail: the details show first,
// in the same turn.
async function selectAsked(keyboard, target, uri) {
    await select(keyboard, target, uri, previewName(uri));
    await waitFor('its details', () => details().includes('kompas-preview'));
}

async function startTwo(keyboard, target, runs) {
    await selectAndOpen(keyboard, target, PREVIEW.madeA);
    await waitFor('the first run', () => runs.length === 1);
    await select(keyboard, target, PREVIEW.madeB, 'the second');
    await waitFor('the second run', () => runs.length === 2);
}

// Section 5.13: a file that is asked for again while its thumbnail is made joins that run,
// which takes no second place and serves the later asker.
async function previewThumbnailJoin() {
    await withThumbnailers({ hold: true }, async ({ runs }) => {
        await withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
            await startTwo(keyboard, target, runs);
            await selectAsked(keyboard, target, PREVIEW.madeA);
            runs[1].settle();
            await waitOut(200);
            assert(runs.length === 2, `the file got a second run: ${runs.length} runs`);
            await selectAsked(keyboard, target, PREVIEW.madeC);
            await waitFor('the free place to be taken', () => runs.length === 3);
            assert(runs[2].uri === PREVIEW.madeC, `${previewName(runs[2].uri)} took the free place`);
            runs[2].settle();
            await selectAsked(keyboard, target, PREVIEW.madeA);
            assert(image() === null, 'a picture shows before the run ended');
            runs[0].settle();
            await waitFor('the picture of the joined run', () => image() !== null);
            await waitFor('the thumbnail to be saved', () => exists(thumbnailPath(PREVIEW.madeA)));
            assert(runs.length === 3, `${runs.length} runs`);
        });
    });
}

// Section 5.13: a file that still waits for its place is joined too.
async function previewThumbnailJoinWaiting() {
    await withThumbnailers({ hold: true }, async ({ runs }) => {
        await withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
            await startTwo(keyboard, target, runs);
            await selectAsked(keyboard, target, PREVIEW.madeC);
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('the pane to close', () => !pane().visible);
            await openPane(keyboard);
            await waitFor('its details', () => details().includes('kompas-preview'));
            runs[0].settle();
            await waitFor('the waiting run to start', () => runs.length === 3);
            runs[1].settle();
            await waitOut(200);
            assert(runs.length === 3 && runs[2].uri === PREVIEW.madeC, `${runs.length} runs`);
            runs[2].settle();
            await waitFor('the picture', () => image() !== null);
        });
    });
}

// Section 5.13: a joined run that fails is recorded and logged for the asker that still wants it.
async function previewThumbnailJoinFailure() {
    const logged = () => kompasLogLines('the thumbnail failed: g-io-error-quark 0');
    const before = logged();
    await withThumbnailers({ hold: true, fails: true }, async ({ runs }) => {
        await withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
            await startTwo(keyboard, target, runs);
            await selectAsked(keyboard, target, PREVIEW.madeA);
            runs[0].settle();
            await waitFor('the failure to be logged', () => logged() === before + 1);
            assert(exists(failedPath(PREVIEW.madeA)), 'the failure is not recorded');
            assert(image() === null && paneIcon().visible, 'the icon is gone');
            assert(runs.length === 2, `${runs.length} runs`);
        });
    });
}

// Records the size of each thumbnail factory made while `body` runs.
async function withMadeSizes(body) {
    const factory = GnomeDesktop.DesktopThumbnailFactory;
    const original = factory.new;
    const sizes = [];
    factory.new = (size) => {
        sizes.push(size);
        return original.call(factory, size);
    };
    const theme = St.ThemeContext.get_for_stage(global.stage);
    const scale = theme.scale_factor;
    try {
        await body(sizes, theme);
    } finally {
        theme.scale_factor = scale;
        factory.new = original;
    }
}

// Section 5.13: the size is XLARGE above scale factor 1. A new factory is made when the wanted
// size changes, and a run keeps the one it started with.
async function previewThumbnailSize() {
    const { LARGE, XLARGE } = GnomeDesktop.DesktopThumbnailSize;
    await withThumbnailers({ hold: true }, async ({ runs }) => {
        await withMadeSizes((sizes, theme) =>
            withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
                await startTwo(keyboard, target, runs);
                assert(runs[0].factory === runs[1].factory, 'the same size made another factory');
                theme.scale_factor = 2;
                await selectAsked(keyboard, target, PREVIEW.madeA);
                runs[0].settle();
                await waitFor('the first size to be saved', () => exists(thumbnailPath(PREVIEW.madeA)));
                assert(!exists(extraLargePath(PREVIEW.madeA)), 'the run changed its factory');
                await selectAsked(keyboard, target, PREVIEW.madeC);
                await waitFor('a run at scale 2', () => runs.length === 3);
                assert(sizes.at(-1) === XLARGE, `the sizes made are ${sizes.join()}`);
                runs[2].settle();
                await waitFor('the larger size to be saved', () => exists(extraLargePath(PREVIEW.madeC)));
                theme.scale_factor = 1;
                await selectAsked(keyboard, target, PREVIEW.madeD);
                await waitFor('a run at scale 1', () => runs.length === 4);
                assert(sizes.at(-1) === LARGE, `the sizes made are ${sizes.join()}`);
            }),
        );
    });
}

// Section 5.13: a file changed less than 3 seconds ago gets a picture, which is not saved, and
// a failure of it is not recorded.
async function previewThumbnailYoungFile() {
    const logged = () => kompasLogLines('the thumbnail failed: g-io-error-quark 0');
    for (const fails of [false, true]) {
        const before = logged();
        await withThumbnailers({ fails }, async ({ runs }) => {
            await withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
                setModified(PREVIEW.madeA, now());
                await selectAndOpen(keyboard, target, PREVIEW.madeA);
                await waitFor('the run to end', () => (fails ? logged() === before + 1 : image() !== null));
                await waitOut(300);
                assert(runs.length === 1, `${runs.length} runs`);
                assert(!exists(thumbnailPath(PREVIEW.madeA)), 'a young file was saved');
                assert(!exists(failedPath(PREVIEW.madeA)), 'a young file was recorded as failed');
            });
        });
    }
}

// Replaces one `_finish` of local files with one that fails for a preview file.
async function withFailingFinish(name, body) {
    const proto = Object.getPrototypeOf(Gio.File.new_for_path('/'));
    const own = Object.hasOwn(proto, name);
    const original = proto[name];
    proto[name] = function (result) {
        const value = original.call(this, result);
        if (!(this.get_uri() ?? '').includes('kompas-preview')) return value;
        value.close(null);
        throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED, `Invented refusal of ${this.get_path()}`);
    };
    try {
        await body();
    } finally {
        if (own) proto[name] = original;
        else delete proto[name];
    }
}

// Section 5.13: a failed read of a text or a folder keeps the icon, name and details, and logs
// the code only.
async function previewContentFailures() {
    writeContent();
    // G_IO_ERROR_PERMISSION_DENIED is code 14 (gioenums.h).
    const logged = (what) => kompasLogLines(`${what} failed: g-io-error-quark 14`);
    const cases = [
        ['read_finish', TEXT_TERM, [PREVIEW.notes, PREVIEW.blank], 'reading the text'],
        ['enumerate_children_finish', SHELF_TERM, [PREVIEW.shelf, PREVIEW.crowd], 'reading the folder'],
    ];
    const named = () => ['Invented refusal', 'harbour.txt', 'Invented shelf'].map((word) => logLines(word)).join();
    const names = named();
    for (const [method, term, uris, what] of cases) {
        const before = logged(what);
        await withFailingFinish(method, () =>
            withQuery(term, uris, async (target, keyboard) => {
                await selectAndOpen(keyboard, target, uris[0]);
                await waitFor(`${what} to fail`, () => logged(what) === before + 1);
                assert(paneIcon().visible && !textLabel().visible && !contentsLabel().visible, `${what} shows content`);
                assert(paneName() === previewName(uris[0]) && details().includes('kompas-preview'), `the pane lost ${JSON.stringify(details())}`);
                assert(!details().includes('items'), `a failed folder has a count: ${JSON.stringify(details())}`);
            }),
        );
    }
    assert(named() === names, 'a log line has a message or a name');
}

// Fails `name` on the stream of a preview file, or on the enumerator of a preview folder, and
// gives `body` the objects it failed on.
async function withFailingRead(name, body) {
    const files = Object.getPrototypeOf(Gio.File.new_for_path('/'));
    const ownOpen = Object.hasOwn(files, 'read_finish');
    const open = files.read_finish;
    const streams = new Set();
    files.read_finish = function (result) {
        const stream = open.call(this, result);
        if ((this.get_uri() ?? '').includes('kompas-preview')) streams.add(stream);
        return stream;
    };
    const enumerates = name === 'next_files_finish';
    const proto = enumerates ? Gio.FileEnumerator.prototype : Gio.InputStream.prototype;
    const own = Object.hasOwn(proto, name);
    const original = proto[name];
    const failed = [];
    proto[name] = function (result) {
        const value = original.call(this, result);
        const ours = enumerates ? (this.get_container().get_uri() ?? '').includes('kompas-preview') : streams.has(this);
        if (!ours) return value;
        failed.push(this);
        throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED, 'Invented refusal of a read');
    };
    try {
        await body(failed);
    } finally {
        if (own) proto[name] = original;
        else delete proto[name];
        if (ownOpen) files.read_finish = open;
        else delete files.read_finish;
    }
}

// Section 5.13: a read that fails after the file or folder was opened is logged by its code,
// and what was opened is closed.
async function previewReadFailures() {
    writeContent();
    const logged = (what) => kompasLogLines(`${what} failed: g-io-error-quark 14`);
    const cases = [
        ['read_bytes_finish', TEXT_TERM, [PREVIEW.notes, PREVIEW.blank], 'reading the text'],
        ['next_files_finish', SHELF_TERM, [PREVIEW.shelf, PREVIEW.crowd], 'reading the folder'],
    ];
    const named = () => ['Invented refusal', 'notes.txt', 'Invented shelf'].map((word) => logLines(word)).join();
    const names = named();
    for (const [method, term, uris, what] of cases) {
        const before = logged(what);
        await withFailingRead(method, (failed) =>
            withQuery(term, uris, async (target, keyboard) => {
                await selectAndOpen(keyboard, target, uris[0]);
                await waitFor(`${what} to fail`, () => logged(what) === before + 1);
                assert(failed.length === 1, `${failed.length} reads failed`);
                await waitFor(`${method} to close what it read`, () => failed[0].is_closed());
                assert(paneIcon().visible && !textLabel().visible && !contentsLabel().visible, `${what} shows content`);
            }),
        );
    }
    assert(named() === names, 'a log line has a message or a name');
}

// Section 5.13: a thumbnail that cannot be saved still shows, a failure that cannot be
// recorded is logged, and windows that cannot be listed leave the pane without them.
async function previewThumbnailWriteFailures() {
    const refuse = () => {
        throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED, 'Invented refusal');
    };
    const cases = [
        ['save_thumbnail_finish', false, 'saving the thumbnail failed: g-io-error-quark 14'],
        ['create_failed_thumbnail_finish', true, 'recording a failed thumbnail failed: g-io-error-quark 14'],
    ];
    const refusals = logLines('Invented refusal');
    for (const [method, fails, line] of cases) {
        const before = kompasLogLines(line);
        await withThumbnailers({ fails }, () =>
            withFactory({ [method]: refuse }, () =>
                withQuery(MAKE_TERM, MADE, async (target, keyboard) => {
                    await selectAndOpen(keyboard, target, PREVIEW.madeA);
                    await waitFor(`the log line of ${method}`, () => kompasLogLines(line) === before + 1);
                    assert(fails ? paneIcon().visible : image() !== null, `${method} left the wrong picture`);
                }),
            ),
        );
    }
    assert(logLines('Invented refusal') === refusals, 'a log line has a message');
}

// Section 5.13: windows that cannot be listed leave the app's name and line 2.
async function previewWindowListFailure() {
    const failed = () => kompasLogLines('listing windows failed');
    const before = failed();
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Test App', APP_ID);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, APP_ID);
            const proto = Object.getPrototypeOf(global.display);
            const own = Object.hasOwn(proto, 'get_tab_list');
            const original = proto.get_tab_list;
            proto.get_tab_list = () => {
                throw new Error('Invented refusal');
            };
            try {
                await openPane(keyboard);
            } finally {
                if (own) proto.get_tab_list = original;
                else delete proto.get_tab_list;
            }
            assert(failed() === before + 1, `${failed() - before} failures were logged`);
            assert(paneName() === 'Kompas Test App' && !contentsLabel().visible, `the pane shows ${JSON.stringify([paneName(), contentsLabel().text])}`);
        });
    });
}

export const previewContentChecks = [
    ['preview-new-thumbnail', previewNewThumbnail],
    ['preview-thumbnail-failure', previewThumbnailFailure],
    ['preview-thumbnail-queue', previewThumbnailQueue],
    ['preview-thumbnail-dropped', previewThumbnailDropped],
    ['preview-thumbnail-join', previewThumbnailJoin],
    ['preview-thumbnail-join-waiting', previewThumbnailJoinWaiting],
    ['preview-thumbnail-join-failure', previewThumbnailJoinFailure],
    ['preview-thumbnail-size', previewThumbnailSize],
    ['preview-thumbnail-young-file', previewThumbnailYoungFile],
    ['preview-text', previewText],
    ['preview-folder-contents', previewFolderContents],
    ['preview-app-windows', previewAppWindows],
    ['preview-content-failures', previewContentFailures],
    ['preview-read-failures', previewReadFailures],
    ['preview-thumbnail-write-failures', previewThumbnailWriteFailures],
    ['preview-window-list-failure', previewWindowListFailure],
];
