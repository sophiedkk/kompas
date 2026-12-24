// Checks for the pick history and the empty state (docs/architecture.md sections 5.7 and 8).
// Each empty state check sets the setting it tests and restores the old value.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { FAST_PROVIDER, providerResultId, resetTestProviders } from './fake-providers.js';
import {
    APP_ID,
    HIDDEN_ID,
    HISTORY_PATH,
    LAUNCH_ID,
    LAUNCH_MARKER,
    THROW_MARKER,
    assert,
    findActor,
    findActors,
    kompas,
    kompasLogLines,
    requireTestWindows,
    rowFor,
    searchFor,
    settings,
    waitFor,
    windowCleanup,
    windowResultId,
    withEmptyState,
    withOpenPopup,
    withSetting,
} from './helpers.js';

const HISTORY_QUERY = 'Kompas';
const SHELL_SCHEMA = 'org.gnome.shell';
const FAVOURITES_KEY = 'favorite-apps';
const UNKNOWN_APP_ID = 'kompas-unknown-app.desktop';

export function historyEntries() {
    if (!GLib.file_test(HISTORY_PATH, GLib.FileTest.EXISTS)) return [];
    const [, bytes] = GLib.file_get_contents(HISTORY_PATH);
    // NOTE: _g_local_file_output_stream_replace (gio/glocalfileoutputstream.c, GLib 2.90.2) writes a file that did not exist in place,
    // so the first save leaves it empty for a moment.
    return bytes.length === 0 ? [] : JSON.parse(new TextDecoder().decode(bytes)).entries;
}

function pickBySearch(query, id) {
    return withOpenPopup(async (target) => {
        await searchFor(target, query, id);
        rowFor(target, id).emit('clicked', 1);
        assert(!target.isOpen, 'popup is still open after activating a result');
    });
}

// Section 8.2. Picks the lowest listed test app once and checks that the next search lists it
// higher, and that the file holds the pick with no more than the four fields of section 8.2.
async function pickHistory() {
    let before;
    await withOpenPopup(async (target) => {
        await searchFor(target, HISTORY_QUERY, APP_ID);
        before = target.resultIds.indexOf(APP_ID);
        assert(before > 0, `${APP_ID} is already first: [${[...target.resultIds].join(', ')}]`);
        rowFor(target, APP_ID).emit('clicked', 1);
        assert(!target.isOpen, 'popup is still open after activating a result');
    });
    await withOpenPopup(async (target) => {
        await searchFor(target, HISTORY_QUERY, APP_ID);
        const after = target.resultIds.indexOf(APP_ID);
        assert(after < before, `${APP_ID} moved from row ${before} to row ${after}, expected higher`);
    });
    await waitFor('the history file to hold the pick', () => historyEntries().some((entry) => entry.id === APP_ID && entry.prefix === 'kompas'));
    for (const entry of historyEntries()) {
        const keys = Object.keys(entry).sort().join(',');
        assert(keys === 'count,id,lastPick,prefix', `a history entry has the fields ${keys}`);
    }
}

// Puts a provider pick and the pick of a window that has closed since into the history.
async function pickProviderAndClosedWindow() {
    await pickBySearch('kompasprobe', providerResultId(FAST_PROVIDER, 'probe-one'));
    resetTestProviders();
    const { alpha } = await requireTestWindows();
    await pickBySearch('Window Alpha', windowResultId(alpha));
    await windowCleanup();
}

// Section 8.4: the last picks show first, and neither a provider result nor a closed window
// shows although the history holds both.
async function emptyStateRecent() {
    const fallback = settings().get_default_value('empty-state').unpack();
    assert(fallback === 'recent', `empty-state defaults to ${fallback}, expected recent`);
    await pickProviderAndClosedWindow();
    const open = new Set(global.display.list_all_windows().map(windowResultId));
    const picked = historyEntries().map((entry) => entry.id);
    assert(picked.some((id) => id.startsWith('provider:')), 'no provider pick in the history');
    assert(picked.some((id) => id.startsWith('window:') && !open.has(id)), 'no closed window in the history');
    await withEmptyState('recent', async () => {
        await pickBySearch('Kompas Launch', LAUNCH_ID);
        await pickBySearch('Kompas Test', APP_ID);
        await withOpenPopup((target) => {
            const ids = [...target.resultIds];
            const listed = `the empty state lists [${ids.join(', ')}]`;
            assert(ids[0] === APP_ID && ids[1] === LAUNCH_ID, `${listed}, expected ${APP_ID} then ${LAUNCH_ID}`);
            assert(ids.length <= 5, `${listed}, more than 5`);
            assert(new Set(ids).size === ids.length, `${listed}, with a result twice`);
            assert(!ids.some((id) => id.startsWith('provider:')), `${listed}, with a provider result`);
            assert(!ids.some((id) => id.startsWith('window:') && !open.has(id)), `${listed}, with a closed window`);
            rowFor(target, LAUNCH_ID).emit('clicked', 1);
            assert(!target.isOpen, 'popup is still open after activating an empty state row');
        });
        await waitFor('the history file to hold the empty state pick under the empty prefix', () =>
            historyEntries().some((entry) => entry.id === LAUNCH_ID && entry.prefix === ''),
        );
        await withOpenPopup((target) => {
            const ids = [...target.resultIds];
            assert(ids[0] === LAUNCH_ID, `the empty state lists [${ids.join(', ')}], expected ${LAUNCH_ID} first`);
        });
    });
    // Both launches of the launch app create the marker; other checks start without it.
    await waitFor('the launched app to create its marker file', () => GLib.file_test(LAUNCH_MARKER, GLib.FileTest.EXISTS));
    Gio.File.new_for_path(LAUNCH_MARKER).delete(null);
}

// Section 5.7: `nothing` shows only the entry.
async function emptyStateNothing() {
    await withEmptyState('nothing', () =>
        withOpenPopup((target) => {
            const ids = [...target.resultIds];
            assert(ids.length === 0, `the empty state lists [${ids.join(', ')}], expected nothing`);
            assert(findActors('kompas-row').length === 0, 'a kompas-row actor is on the stage');
            assert(!findActor('kompas-results').visible, 'the result list is visible');
        }),
    );
}

// Section 5.7: an unknown id and a NoDisplay app are dropped, and an id given twice shows once.
async function emptyStateFavourites() {
    const shell = new Gio.Settings({ schema_id: SHELL_SCHEMA });
    const favourites = new GLib.Variant('as', [APP_ID, UNKNOWN_APP_ID, HIDDEN_ID, LAUNCH_ID, APP_ID]);
    await withSetting(shell, FAVOURITES_KEY, favourites, () =>
        withEmptyState('favourites', () =>
            withOpenPopup((target) => {
                const ids = [...target.resultIds];
                assert(ids.join(',') === `${APP_ID},${LAUNCH_ID}`, `the empty state lists [${ids.join(', ')}], expected ${APP_ID} and ${LAUNCH_ID}`);
            }),
        ),
    );
}

// Section 5.7: an empty state that throws is logged by name and leaves the list empty; typing
// still searches.
async function emptyStateThrows() {
    const { EmptyStateList } = await import(`${kompas().dir.get_uri()}/empty-state-list.js`);
    const original = EmptyStateList.prototype.list;
    EmptyStateList.prototype.list = () => {
        throw new Error(`${THROW_MARKER}: empty state`);
    };
    const before = kompasLogLines('empty state failed');
    try {
        await withOpenPopup(async (target) => {
            const ids = [...target.resultIds];
            assert(ids.length === 0, `the empty state lists [${ids.join(', ')}] after it threw`);
            await waitFor('a Kompas log line for the empty state', () => kompasLogLines('empty state failed') > before);
            assert(kompasLogLines(THROW_MARKER) === 0, 'a Kompas log line carries the error message');
            await searchFor(target, 'Kompas Test', APP_ID);
        });
    } finally {
        EmptyStateList.prototype.list = original;
    }
}

export const historyChecks = [
    ['pick-history', pickHistory],
    ['empty-state-recent', emptyStateRecent],
    ['empty-state-nothing', emptyStateNothing],
    ['empty-state-favourites', emptyStateFavourites],
    ['empty-state-throws', emptyStateThrows],
];
