// Checks for the pick history and the empty state (docs/architecture.md sections 5.7 and 8).
// Each empty state check sets the setting it tests and restores the old value.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { FAST_PROVIDER, providerResultId, resetTestProviders } from './fake-providers.js';
import {
    APP_ID,
    HIDDEN_ID,
    LAUNCH_ID,
    LAUNCH_MARKER,
    THROW_MARKER,
    assert,
    childNamed,
    findActor,
    findActors,
    historyEntries,
    kompas,
    kompasLogLines,
    requireTestWindows,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    settings,
    tapKey,
    waitFor,
    windowCleanup,
    windowResultId,
    withEmptyState,
    withKeyboard,
    withOpenPopup,
    withSetting,
} from './helpers.js';

const HISTORY_QUERY = 'Kompas';
// The Forget Picks checks forget every pick of their app, so they take one that no other check
// counts on, under a query whose results all fit the row of icons.
const FORGET_QUERY = 'Kompas P';
const FORGET_ID = 'kompas-provider-app.desktop';
const SHELL_SCHEMA = 'org.gnome.shell';
const FAVOURITES_KEY = 'favorite-apps';
const UNKNOWN_APP_ID = 'kompas-unknown-app.desktop';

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

const FORGET = 'Forget Picks';

function actionLabels() {
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label')?.text ?? null);
}

// Selects the result `id` and shows its action list.
async function showActionsOf(keyboard, target, id) {
    await selectResult(keyboard, target, id);
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor(`the action list of ${id}`, () => actionLabels().length > 0);
}

// Moves to the last action, which Forget Picks is, and runs it with Enter.
async function runLastAction(keyboard) {
    const rows = findActors('kompas-action-row');
    for (let step = 1; step < rows.length; step++) tapKey(keyboard, Clutter.KEY_Down);
    await waitFor('the last action to be selected', () => rows.at(-1).has_style_pseudo_class('selected'));
    tapKey(keyboard, Clutter.KEY_Return);
    await waitFor('the results to show again', () => actionLabels().length === 0);
}

// Forgets what an earlier check picked for `id`, so a check starts from no pick.
async function forgetEarlierPicks(id) {
    await withOpenPopup(async (target) => {
        await searchFor(target, FORGET_QUERY, id);
        await withKeyboard(async (keyboard) => {
            await showActionsOf(keyboard, target, id);
            if (actionLabels().includes(FORGET)) await runLastAction(keyboard);
        });
    });
}

function holdsPick(id) {
    return historyEntries().some((entry) => entry.id === id);
}

// Picks the app often enough to outrank what other checks picked.
async function pickOften() {
    for (let i = 0; i < 6; i++) await pickBySearch(FORGET_QUERY, FORGET_ID);
    await waitFor('the history file to hold the picks', () => holdsPick(FORGET_ID));
}

// Section 8.5: a result that the history moved up ends its actions with Forget Picks, and one
// it does not know has none. The popup stays open, lists the old order for the same query with
// the result still selected, and the file no longer holds the result.
async function forgetPicksRestoresOrder() {
    await forgetEarlierPicks(FORGET_ID);
    let unpicked;
    await withOpenPopup(async (target) => {
        await searchFor(target, FORGET_QUERY, FORGET_ID);
        unpicked = [...target.resultIds];
        await withKeyboard(async (keyboard) => {
            await showActionsOf(keyboard, target, FORGET_ID);
            assert(!actionLabels().includes(FORGET), `a result without a pick offers [${actionLabels().join(', ')}]`);
        });
    });
    await pickOften();
    await withOpenPopup(async (target) => {
        await searchFor(target, FORGET_QUERY, FORGET_ID);
        const picked = [...target.resultIds];
        assert(picked.indexOf(FORGET_ID) < unpicked.indexOf(FORGET_ID), `the picks did not move ${FORGET_ID} up: [${picked.join(', ')}]`);
        await withKeyboard(async (keyboard) => {
            await showActionsOf(keyboard, target, FORGET_ID);
            assert(actionLabels().at(-1) === FORGET, `the actions are [${actionLabels().join(', ')}]`);
            await runLastAction(keyboard);
            assert(target.isOpen, 'Forget Picks closed the popup');
            const ids = [...target.resultIds];
            assert(ids.join() === unpicked.join(), `the results are [${ids.join(', ')}], expected [${unpicked.join(', ')}]`);
            assert(selectedRow() === ids.indexOf(FORGET_ID), `row ${selectedRow()} is selected, expected ${ids.indexOf(FORGET_ID)}`);
            await showActionsOf(keyboard, target, FORGET_ID);
            assert(!actionLabels().includes(FORGET), `the forgotten result still offers [${actionLabels().join(', ')}]`);
        });
    });
    await waitFor('the history file to drop the result', () => !holdsPick(FORGET_ID));
}

// Section 8.5: in the empty state `recent`, Forget Picks takes the result out of the list, also
// with a click, and the popup stays open.
async function forgetPicksInEmptyState() {
    await pickBySearch(FORGET_QUERY, FORGET_ID);
    await withEmptyState('recent', () =>
        withOpenPopup(async (target) => {
            assert(target.resultIds.includes(FORGET_ID), `the empty state lists [${[...target.resultIds].join(', ')}]`);
            await withKeyboard((keyboard) => showActionsOf(keyboard, target, FORGET_ID));
            const row = findActors('kompas-action-row')[actionLabels().indexOf(FORGET)];
            assert(row, `no ${FORGET} in [${actionLabels().join(', ')}]`);
            row.emit('clicked', 1);
            await waitFor('the recent picks to lose the result', () => actionLabels().length === 0 && !target.resultIds.includes(FORGET_ID));
            assert(target.isOpen, 'Forget Picks closed the popup');
        }),
    );
    await waitFor('the history file to drop the result', () => !holdsPick(FORGET_ID));
}

export const historyChecks = [
    ['forget-picks-order', forgetPicksRestoresOrder],
    ['forget-picks-empty-state', forgetPicksInEmptyState],
    ['pick-history', pickHistory],
    ['empty-state-recent', emptyStateRecent],
    ['empty-state-nothing', emptyStateNothing],
    ['empty-state-favourites', emptyStateFavourites],
    ['empty-state-throws', emptyStateThrows],
];
