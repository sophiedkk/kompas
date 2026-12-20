// Checks for search provider results (docs/architecture.md section 6.3), served by the fakes
// in fake-providers.js.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    BROKEN_ERROR,
    BROKEN_TERM,
    FAST_PROVIDER,
    LATE_ID,
    LATE_TERM,
    SLOW_PROVIDER,
    providerResultId,
    testProviders,
    withProviderQuery,
} from './fake-providers.js';
import {
    APP_ID,
    assert,
    describe,
    idle,
    kompasLogLines,
    rowFor,
    rowParts,
    searchFor,
    selectedRow,
    tapKey,
    waitFor,
    waitForLayout,
    withKeyboard,
    withOpenPopup,
} from './helpers.js';

const ABSENT_PROVIDER = 'local.kompas.TestWindow.desktop';
const ABSENT_BUS_NAME = 'local.kompas.AbsentProvider';

// Section 5.2 and section 6.3: provider results show without a kind icon, keep the empty kind column
// and show line 2.
async function providerResults() {
    await withProviderQuery('kompasprobe', async (target) => {
        await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-two'));
        await waitForLayout(target, [providerResultId(FAST_PROVIDER, 'probe-one')]);
        const parts = rowParts(target, providerResultId(FAST_PROVIDER, 'probe-one'));
        assert(parts.kind === null, `provider row kind icon: ${parts.kind}`);
        assert(parts.kindWidth > 0, `provider row kind column width: ${parts.kindWidth}`);
        assert(parts.description === 'Invented provider result', `provider row line 2: ${parts.description}`);
    });
}

// Section 6.3: a slow provider adds its group later without moving the selection.
async function providerSlow() {
    await withProviderQuery('kompasprobe', async (target) => {
        const fastId = providerResultId(FAST_PROVIDER, 'probe-one');
        const slowId = providerResultId(SLOW_PROVIDER, 'slow-one');
        await searchFor(target, 'kompasprobe', fastId);
        await waitFor('the slow provider to hold a query', () => testProviders.slow.pending.length > 0);
        assert(!target.resultIds.includes(slowId), 'the slow result is listed before its provider answered');
        assert(selectedRow() === target.resultIds.indexOf(fastId), `row ${selectedRow()} is selected, not ${fastId}`);
        testProviders.slow.release();
        await searchFor(target, 'kompasprobe', slowId);
        // The slow group sorts first (Kompas Launch App), and the selection stays on its result.
        assert(selectedRow() === target.resultIds.indexOf(fastId), `the selection moved off ${fastId} to row ${selectedRow()}`);
    });
}

// Section 6.3: a refined query calls GetSubsearchResultSet.
async function providerSubsearch() {
    await withProviderQuery('kompasprob', async (target) => {
        await searchFor(target, 'kompasprob', providerResultId(FAST_PROVIDER, 'probe-one'));
        target.setQuery('kompasprobe');
        await waitFor('a subsearch call', () => testProviders.fast.calls.includes('GetSubsearchResultSet'));
        await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-one'));
    });
}

// Section 6.3: Enter calls ActivateResult with the result id and the terms.
async function providerActivate() {
    await withProviderQuery('kompasprobe', async (target) => {
        const id = providerResultId(FAST_PROVIDER, 'probe-one');
        await searchFor(target, 'kompasprobe', id);
        await withKeyboard(async (keyboard) => {
            const index = target.resultIds.indexOf(id);
            for (let step = 0; step < index; step++) tapKey(keyboard, Clutter.KEY_Down);
            await waitFor(`row ${index} to be selected`, () => selectedRow() === index);
            tapKey(keyboard, Clutter.KEY_Return);
        });
        await waitFor('ActivateResult on the fast provider', () => testProviders.fast.activated.length > 0);
        const [{ id: activated, terms }] = testProviders.fast.activated;
        assert(activated === 'probe-one', `ActivateResult got ${activated}`);
        assert(terms.join(' ') === 'kompasprobe', `ActivateResult got the terms [${terms.join(', ')}]`);
    });
}

// Section 6.3: a provider listed in `disabled` is not called.
async function providerDisabled() {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.search-providers' });
    const disabled = settings.get_strv('disabled');
    settings.set_strv('disabled', [...disabled, FAST_PROVIDER]);
    try {
        await withProviderQuery('kompasprobe', async (target) => {
            await waitFor('the slow provider to hold a query', () => testProviders.slow.pending.length > 0);
            testProviders.slow.release();
            await searchFor(target, 'kompasprobe', providerResultId(SLOW_PROVIDER, 'slow-one'));
            assert(testProviders.fast.calls.length === 0, `the disabled provider got ${testProviders.fast.calls.join(', ')}`);
            assert(!target.resultIds.some((id) => id.startsWith(`provider:${FAST_PROVIDER}:`)), 'a disabled provider result is listed');
        });
    } finally {
        settings.set_strv('disabled', disabled);
    }
}

// Section 6.3: a failing provider is logged by its D-Bus error name, without the message.
async function providerFails() {
    const before = kompasLogLines(BROKEN_ERROR);
    await withProviderQuery(BROKEN_TERM, async () => {
        await waitFor(`a Kompas log line that names ${BROKEN_ERROR}`, () => kompasLogLines(BROKEN_ERROR) > before);
        assert(kompasLogLines('secret detail') === 0, 'the log line carries the D-Bus error message');
    });
}

// Calls the absent provider the way Kompas does; the bus answers in order, so once this call
// failed, Kompas's earlier call for the same query has failed too.
function callAbsentProvider() {
    return new Promise((resolve) => {
        Gio.DBus.session.call(ABSENT_BUS_NAME, '/local/kompas/AbsentProvider', 'org.gnome.Shell.SearchProvider2', 'GetInitialResultSet',
            new GLib.Variant('(as)', [['kompasprobe']]), null, Gio.DBusCallFlags.NO_AUTO_START, -1, null, (connection, result) => {
                try {
                    connection.call_finish(result);
                    resolve('answered');
                } catch (error) {
                    resolve(error.matches(Gio.DBusError, Gio.DBusError.NAME_HAS_NO_OWNER) || error.matches(Gio.DBusError, Gio.DBusError.SERVICE_UNKNOWN) ? 'no owner' : describe(error));
                }
            });
    });
}

// Section 6.3: an AutoStart=false provider whose bus name has no owner is not logged.
async function providerNotRunning() {
    const before = kompasLogLines(ABSENT_PROVIDER);
    await withProviderQuery('kompasprobe', async (target) => {
        await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-one'));
        const answer = await callAbsentProvider();
        assert(answer === 'no owner', `the absent provider's bus name answered: ${answer}`);
        await idle();
        assert(kompasLogLines(ABSENT_PROVIDER) === before, 'Kompas logged a provider that is not running');
    });
}

// Section 6.3: a provider group arriving late keeps the rows before it, so a click on one is
// not lost.
async function lateResultsKeepRows() {
    await withOpenPopup(async (target) => {
        await searchFor(target, LATE_TERM, APP_ID);
        const row = rowFor(target, APP_ID);
        await waitFor('the fast provider group', () => target.resultIds.includes(providerResultId(FAST_PROVIDER, LATE_ID)));
        assert(rowFor(target, APP_ID) === row, 'the late group replaced the app row');
        assert(row.get_parent() !== null, 'the app row left the list');
    });
}

export const providerChecks = [
    ['provider-results', providerResults],
    ['provider-slow', providerSlow],
    ['provider-subsearch', providerSubsearch],
    ['provider-activate', providerActivate],
    ['provider-disabled', providerDisabled],
    ['provider-fails', providerFails],
    ['provider-not-running', providerNotRunning],
    ['late-results-keep-rows', lateResultsKeepRows],
];
