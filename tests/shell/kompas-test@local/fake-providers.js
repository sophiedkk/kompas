// Invented search providers and a fake file manager on the shell's own session connection
// (docs/architecture.md sections 6.3 and 13.2). The harness writes the providers' .ini files
// and disables the host's providers in the throwaway settings.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { assert, waitFor, withOpenPopup } from './helpers.js';

const PROVIDER_BUS_NAME = 'local.kompas.TestProvider';
// Kompas takes a provider for Files only on this name (docs/architecture.md section 6.3).
const FILES_BUS_NAME = 'org.gnome.Nautilus';
export const FAST_PROVIDER = 'kompas-test-app.desktop';
export const SLOW_PROVIDER = 'kompas-launch-app.desktop';
export const PROVIDER_XML = `<node><interface name="org.gnome.Shell.SearchProvider2">
<method name="GetInitialResultSet"><arg type="as" direction="in"/><arg type="as" direction="out"/></method>
<method name="GetSubsearchResultSet"><arg type="as" direction="in"/><arg type="as" direction="in"/><arg type="as" direction="out"/></method>
<method name="GetResultMetas"><arg type="as" direction="in"/><arg type="aa{sv}" direction="out"/></method>
<method name="ActivateResult"><arg type="s" direction="in"/><arg type="as" direction="in"/><arg type="u" direction="in"/></method>
<method name="LaunchSearch"><arg type="as" direction="in"/><arg type="u" direction="in"/></method>
</interface></node>`;

// The fast provider finds two results for this term and the slow one finds one.
export const PROVIDER_TERM = 'kompasprob';

export function providerResultId(desktopId, id) {
    return `provider:${desktopId}:${id}`;
}

// The fast provider answers at once; the slow one holds its answer for a term it knows, even
// an empty one, until a check releases it. `answers` maps a term to the ids it finds;
// `extraMeta` adds meta keys for an id.
function makeProvider(answers, slow, extraMeta = () => ({})) {
    // `launchMode` answers LaunchSearch at once, fails it or holds it until the next reset.
    const state = { calls: [], activated: [], pending: [], launched: [], held: [], launchMode: 'answer' };
    const answer = (terms) => answers.find(([term]) => terms.join(' ').includes(term))?.[1];
    const reply = (invocation, terms) => {
        const found = answer(terms);
        if (slow && found !== undefined) state.pending.push({ invocation, found });
        else invocation.return_value(new GLib.Variant('(as)', [found ?? []]));
    };
    state.release = () => {
        for (const { invocation, found } of state.pending.splice(0)) invocation.return_value(new GLib.Variant('(as)', [found]));
    };
    const impl = {
        GetInitialResultSetAsync([terms], invocation) {
            state.calls.push('GetInitialResultSet');
            reply(invocation, terms);
        },
        GetSubsearchResultSetAsync([, terms], invocation) {
            state.calls.push('GetSubsearchResultSet');
            reply(invocation, terms);
        },
        GetResultMetasAsync([wanted], invocation) {
            const metas = wanted.map((id) => ({
                id: new GLib.Variant('s', id),
                name: new GLib.Variant('s', `Probe ${id}`),
                description: new GLib.Variant('s', 'Invented provider result'),
                ...extraMeta(id),
            }));
            invocation.return_value(new GLib.Variant('(aa{sv})', [metas]));
        },
        ActivateResultAsync([id, terms], invocation) {
            state.activated.push({ id, terms });
            invocation.return_value(null);
        },
        LaunchSearchAsync([terms, timestamp], invocation) {
            state.launched.push({ terms, timestamp });
            // The message holds the terms, so a log line that carries it fails the check.
            if (state.launchMode === 'fail') invocation.return_dbus_error(LAUNCH_ERROR, `secret detail ${terms.join(' ')}`);
            else if (state.launchMode === 'hold') state.held.push(invocation);
            else invocation.return_value(null);
        },
    };
    state.exported = Gio.DBusExportedObject.wrapJSObject(PROVIDER_XML, impl);
    return state;
}

export const LAUNCH_ERROR = 'local.kompas.Error.Launch';
// More results than a card lists, so the heading counts the rest (section 5.11).
export const MANY_TERM = 'kompasmany';
export const MANY_IDS = Array.from({ length: 17 }, (_, index) => `many-${index + 1}`);

// Section 8.1: nothing matches the quiet term, and the slow provider holds its empty answer;
// the late term matches only the slow provider's held result.
export const QUIET_TERM = 'kompasquiet';
export const SLOW_ONLY_TERM = 'kompaslateonly';
export const SLOW_ONLY_ID = 'late-only';

// Section 8.1: enough fast results to scroll a short list, with the slow group landing above.
export const TALL_TERM = 'kompastall';
export const TALL_IDS = ['tall-one', 'tall-two', 'tall-three', 'tall-four', 'tall-five'];

// Section 6.7: typos of the invented app "Darkroom Photos". The slow provider holds its empty
// answer for the first and finds one result for the second.
export const NEAR_HELD_TERM = 'darkrom';
export const NEAR_FOUND_TERM = 'darkroon';
export const NEAR_FOUND_ID = 'near-late';

export const BROKEN_TERM = 'kompasbroken';
export const BROKEN_ERROR = 'local.kompas.Error.Broken';

// Fails with a D-Bus error whose message must never reach the log.
function makeBrokenProvider() {
    const fail = (terms, invocation) => {
        if (terms.join(' ').includes(BROKEN_TERM)) invocation.return_dbus_error(BROKEN_ERROR, `secret detail ${BROKEN_TERM}`);
        else invocation.return_value(new GLib.Variant('(as)', [[]]));
    };
    const impl = {
        GetInitialResultSetAsync([terms], invocation) {
            fail(terms, invocation);
        },
        GetSubsearchResultSetAsync([, terms], invocation) {
            fail(terms, invocation);
        },
    };
    return Gio.DBusExportedObject.wrapJSObject(PROVIDER_XML, impl);
}

// Paste back and Copy read clipboardText, as Calculator and Characters send it.
export const CLIP_TERM = 'kompasclip';
export const CLIP_ID = 'clip-one';
export const CLIP_TEXT = 'Invented 12.75';
// Section 7.3: a text with a line break is never pasted.
export const LINES_TERM = 'kompaslines';
export const LINES_ID = 'lines-one';
export const LINES_TEXT = 'Invented line\n';
// Apps match without case and the fast provider with it, so only the checks of a late group
// send this query: it finds the test app at once and one provider result later.
export const LATE_TERM = 'kompas test app';
export const LATE_ID = 'late-one';

// The row name bolds the query and shows markup characters as written (section 5.2).
export const MARKUP_TERM = 'kompasmarkup';
export const MARKUP_ID = 'markup-one';
export const MARKUP_NAME = 'Invented <b> & Kompasmarkup notes';

// The Files actions (docs/architecture.md section 7.1) need URI ids. The failing one makes the
// fake file manager refuse ShowItems.
export const FILES_TERM = 'kompasfiles';
export const FILES_PROVIDER = 'org.gnome.Nautilus.desktop';
export const FILES_PATH = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-files', 'Invented notes.txt']);
export const FILES_URI = GLib.filename_to_uri(FILES_PATH, null);
export const FILES_TRASH_URI = 'trash:///kompas-invented.txt';
export const FILES_FAIL_URI = GLib.filename_to_uri(GLib.build_filenamev([GLib.get_home_dir(), 'kompas-files', 'kompas-fail.txt']), null);

// The preview pane (section 5.9): files that preview-checks.js writes, one kind per id. A group
// shows 5 rows (section 6.3), so the folder and the remote file have a term of their own.
export const PICTURE_TERM = 'kompaspicture';
export const FOLDER_TERM = 'kompasfolders';
// The files of section 5.13: texts, pictures without a thumbnail and folders.
export const TEXT_TERM = 'kompastexts';
export const MAKE_TERM = 'kompasmakes';
export const SHELF_TERM = 'kompasshelves';
export const PREVIEW_DIR = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-preview']);
function previewUri(name) {
    return GLib.filename_to_uri(GLib.build_filenamev([PREVIEW_DIR, name]), null);
}
export const PREVIEW = {
    thumbed: previewUri('lighthouse.png'),
    plain: previewUri('shopping.txt'),
    outdated: previewUri('outdated.png'),
    broken: previewUri('broken.png'),
    missing: previewUri('gone.txt'),
    folder: previewUri('Invented folder'),
    remote: 'sftp://invented.example/notes.txt',
    notes: previewUri('harbour.txt'),
    markdown: previewUri('recipe.md'),
    zeros: previewUri('zeros.txt'),
    latin: previewUri('latin.txt'),
    blank: previewUri('blank.txt'),
    madeA: previewUri('made-a.png'),
    madeB: previewUri('made-b.png'),
    madeC: previewUri('made-c.png'),
    madeD: previewUri('made-d.png'),
    shelf: previewUri('Invented shelf'),
    crowd: previewUri('Invented crowd'),
};
const PREVIEW_URIS = new Set(Object.values(PREVIEW));
export function previewName(uri) {
    return decodeURIComponent(uri.slice(uri.lastIndexOf('/') + 1));
}

// Section 6.3: Characters sends its glyph only as icon-data (iiibiiay). The bad one's row
// stride is shorter than a row, so Kompas keeps the provider's app icon.
export const GLYPH_TERM = 'kompasglyph';
export const GLYPH_ID = 'glyph-one';
export const GLYPH_BAD_ID = 'glyph-bad';
export const GLYPH_SIZE = 2;

function iconData(rowStride) {
    const pixels = new Uint8Array(rowStride * GLYPH_SIZE).fill(200);
    return new GLib.Variant('(iiibiiay)', [GLYPH_SIZE, GLYPH_SIZE, rowStride, true, 8, 4, pixels]);
}

export const testProviders = {
    fast: makeProvider(
        [
            [PROVIDER_TERM, ['probe-one', 'probe-two']],
            [CLIP_TERM, [CLIP_ID]],
            [LINES_TERM, [LINES_ID]],
            [LATE_TERM, [LATE_ID]],
            [MARKUP_TERM, [MARKUP_ID]],
            [GLYPH_TERM, [GLYPH_ID, GLYPH_BAD_ID]],
            [TALL_TERM, TALL_IDS],
            [MANY_TERM, MANY_IDS],
        ],
        false,
        (id) => {
            if (id === CLIP_ID) return { clipboardText: new GLib.Variant('s', CLIP_TEXT) };
            if (id === LINES_ID) return { clipboardText: new GLib.Variant('s', LINES_TEXT) };
            if (id === GLYPH_ID) return { 'icon-data': iconData(GLYPH_SIZE * 4) };
            if (id === GLYPH_BAD_ID) return { 'icon-data': iconData(GLYPH_SIZE * 4 - 1) };
            if (id === MARKUP_ID) return { name: new GLib.Variant('s', MARKUP_NAME) };
            return {};
        },
    ),
    slow: makeProvider(
        [
            [PROVIDER_TERM, ['slow-one']],
            [QUIET_TERM, []],
            [SLOW_ONLY_TERM, [SLOW_ONLY_ID]],
            [TALL_TERM, ['slow-one']],
            [NEAR_HELD_TERM, []],
            [NEAR_FOUND_TERM, [NEAR_FOUND_ID]],
        ],
        true,
    ),
    files: makeProvider(
        [
            [FILES_TERM, [FILES_URI, FILES_TRASH_URI, FILES_FAIL_URI]],
            [PICTURE_TERM, [PREVIEW.thumbed, PREVIEW.plain, PREVIEW.outdated, PREVIEW.broken, PREVIEW.missing]],
            [FOLDER_TERM, [PREVIEW.folder, PREVIEW.remote]],
            [TEXT_TERM, [PREVIEW.notes, PREVIEW.markdown, PREVIEW.zeros, PREVIEW.latin, PREVIEW.blank]],
            [MAKE_TERM, [PREVIEW.madeA, PREVIEW.madeB, PREVIEW.madeC, PREVIEW.madeD]],
            [SHELF_TERM, [PREVIEW.shelf, PREVIEW.crowd]],
        ],
        false,
        // The preview files show their own name, as Files does, not the probe's.
        (id) => (PREVIEW_URIS.has(id) ? { name: new GLib.Variant('s', previewName(id)) } : {}),
    ),
};

const FILE_MANAGER_NAME = 'org.freedesktop.FileManager1';
export const FILE_MANAGER_ERROR = 'local.kompas.Error.ShowItems';
const FILE_MANAGER_XML = `<node><interface name="org.freedesktop.FileManager1">
<method name="ShowItems"><arg type="as" direction="in"/><arg type="s" direction="in"/></method>
</interface></node>`;

// A fake file manager on the throwaway session bus; owning the name keeps D-Bus from starting
// the host's Nautilus for it.
export const fileManager = { shown: [] };
fileManager.exported = Gio.DBusExportedObject.wrapJSObject(FILE_MANAGER_XML, {
    ShowItemsAsync([uris, startupId], invocation) {
        if (uris.some((uri) => uri.includes('kompas-fail'))) {
            invocation.return_dbus_error(FILE_MANAGER_ERROR, `refused ${uris.join(' ')}`);
            return;
        }
        fileManager.shown.push({ uris, startupId });
        invocation.return_value(null);
    },
});

// scripts/test-shell.fish gives the Files and Calculator providers the host's object paths.
export function providerObjectPath(name) {
    const paths = GLib.get_system_data_dirs().map((dir) => GLib.build_filenamev([dir, 'gnome-shell', 'search-providers', name]));
    const path = paths.find((candidate) => GLib.file_test(candidate, GLib.FileTest.EXISTS));
    assert(path, `no ${name} in ${paths.join(', ')}`);
    const file = new GLib.KeyFile();
    file.load_from_file(path, GLib.KeyFileFlags.NONE);
    return file.get_string('Shell Search Provider', 'ObjectPath');
}

const brokenProvider = makeBrokenProvider();

export async function startTestProviders() {
    testProviders.fast.exported.export(Gio.DBus.session, '/local/kompas/TestProvider');
    testProviders.slow.exported.export(Gio.DBus.session, '/local/kompas/SlowProvider');
    brokenProvider.export(Gio.DBus.session, '/local/kompas/BrokenProvider');
    testProviders.files.exported.export(Gio.DBus.session, providerObjectPath('kompas-files-provider.ini'));
    fileManager.exported.export(Gio.DBus.session, '/org/freedesktop/FileManager1');
    for (const name of [PROVIDER_BUS_NAME, FILES_BUS_NAME, FILE_MANAGER_NAME]) {
        let owned = false;
        Gio.bus_own_name_on_connection(Gio.DBus.session, name, Gio.BusNameOwnerFlags.NONE, () => {
            owned = true;
        }, null);
        await waitFor(`the bus name ${name}`, () => owned);
    }
}

export function resetTestProviders() {
    for (const provider of Object.values(testProviders)) {
        provider.release();
        provider.calls.length = 0;
        provider.activated.length = 0;
        provider.launched.length = 0;
        for (const invocation of provider.held.splice(0)) invocation.return_value(null);
        provider.launchMode = 'answer';
    }
    fileManager.shown.length = 0;
}

export async function withProviderQuery(query, body) {
    resetTestProviders();
    try {
        await withOpenPopup(async (target) => {
            target.setQuery(query);
            await body(target);
        });
    } finally {
        resetTestProviders();
    }
}
