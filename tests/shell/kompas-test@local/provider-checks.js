// Checks for search provider results (docs/architecture.md section 6.3), served by the fakes
// in fake-providers.js.

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    BROKEN_ERROR,
    BROKEN_TERM,
    FAST_PROVIDER,
    GLYPH_BAD_ID,
    GLYPH_ID,
    GLYPH_SIZE,
    GLYPH_TERM,
    LATE_ID,
    LATE_TERM,
    QUIET_TERM,
    SLOW_ONLY_ID,
    SLOW_ONLY_TERM,
    SLOW_PROVIDER,
    providerResultId,
    testProviders,
    withProviderQuery,
} from './fake-providers.js';
import {
    APP_ID,
    assert,
    childNamed,
    click,
    describe,
    findActor,
    findActors,
    hoverUntil,
    idle,
    kompasLogLines,
    listed,
    movePointer,
    moveToCentre,
    rowFor,
    rowParts,
    searchFor,
    selectedRow,
    WEB_ID,
    tapKey,
    waitFor,
    waitForLayout,
    withKeyboard,
    withOpenPopup,
    withPointer,
    withSetting,
} from './helpers.js';

const ABSENT_PROVIDER = 'local.kompas.TestWindow.desktop';
const ABSENT_BUS_NAME = 'local.kompas.AbsentProvider';
// The providers' app names, from the desktop files scripts/test-shell.fish writes.
const FAST_NAME = 'Kompas Test App';
const SLOW_NAME = 'Kompas Launch App';
const FAST_ID = providerResultId(FAST_PROVIDER, 'probe-one');
const SLOW_ID = providerResultId(SLOW_PROVIDER, 'slow-one');

function headerName(header) {
    return childNamed(header, 'kompas-group-name')?.text;
}

function headerNames() {
    return findActors('kompas-group-header').map(headerName).join(', ');
}

// The heading stands at the start of its card, beside the rows and level with the first one.
function assertBeside(header, row, name) {
    assert(header.get_parent().contains(row), `the ${name} heading is not in the card of its rows`);
    const [heading, first] = [header, row].map((actor) => actor.get_transformed_extents());
    assert(heading.get_x() + heading.get_width() <= first.get_x() + 0.5, `the ${name} heading is not beside its rows`);
    assert(Math.abs(heading.get_y() - first.get_y()) <= 1, `the ${name} heading is not level with its first row`);
}

function groupHeader(name) {
    const header = findActors('kompas-group-header').find((actor) => headerName(actor) === name);
    assert(header, `no ${name} header: [${headerNames()}]`);
    return header;
}

// Lists both groups for "kompasprobe": the fast one first, then the slow one, which sorts above
// it, so the slow group's header arrives above the fast result.
async function showBothGroups(target) {
    await searchFor(target, 'kompasprobe', FAST_ID);
    await waitFor('the slow provider to hold a query', () => testProviders.slow.pending.length > 0);
    testProviders.slow.release();
    await searchFor(target, 'kompasprobe', SLOW_ID);
}

// Section 5.10 and section 6.3: a provider result shows its description on its one line.
async function providerResults() {
    await withProviderQuery('kompasprobe', async (target) => {
        await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-two'));
        await waitForLayout(target, [providerResultId(FAST_PROVIDER, 'probe-one')]);
        const parts = rowParts(target, providerResultId(FAST_PROVIDER, 'probe-one'));
        assert(parts.description === 'Invented provider result', `provider row description: ${parts.description}`);
    });
}

// Section 6.3: a result's icon-data becomes its icon, and a malformed one leaves the
// provider's app icon.
async function providerIconData() {
    await withProviderQuery(GLYPH_TERM, async (target) => {
        const good = providerResultId(FAST_PROVIDER, GLYPH_ID);
        const bad = providerResultId(FAST_PROVIDER, GLYPH_BAD_ID);
        await searchFor(target, GLYPH_TERM, bad);
        await waitForLayout(target, [good, bad]);
        const icon = (id) => childNamed(rowFor(target, id), 'kompas-row-icon').gicon;
        const glyph = icon(good);
        assert(glyph instanceof GdkPixbuf.Pixbuf, `the icon-data row shows ${glyph}`);
        assert(glyph.get_width() === GLYPH_SIZE && glyph.get_height() === GLYPH_SIZE, `the icon is ${glyph.get_width()} by ${glyph.get_height()}`);
        // The invented provider app has no Icon key, so its fallback is no icon at all.
        const appIcon = Gio.DesktopAppInfo.new(FAST_PROVIDER).get_icon();
        const fallback = appIcon === null ? icon(bad) === null : icon(bad)?.equal(appIcon);
        assert(fallback, `the malformed icon-data row shows ${icon(bad)}, not the app icon ${appIcon}`);
    });
}

// Section 6.3 and section 8.1: a slow provider adds its group later, and a selection you did
// not move follows it to the top.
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
        // The slow group sorts first (Kompas Launch App).
        assert(target.resultIds.indexOf(slowId) === 0, `${slowId} is not on top: ${listed(target)}`);
        assert(selectedRow() === 0, `row ${selectedRow()} is selected, not ${slowId}`);
        const position = findActor('kompas-results').vadjustment.value;
        assert(position === 0, `the list is scrolled to ${position}`);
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
    const disabled = new GLib.Variant('as', [...settings.get_strv('disabled'), FAST_PROVIDER]);
    await withSetting(settings, 'disabled', disabled, () =>
        withProviderQuery('kompasprobe', async (target) => {
            await waitFor('the slow provider to hold a query', () => testProviders.slow.pending.length > 0);
            testProviders.slow.release();
            await searchFor(target, 'kompasprobe', providerResultId(SLOW_PROVIDER, 'slow-one'));
            assert(testProviders.fast.calls.length === 0, `the disabled provider got ${testProviders.fast.calls.join(', ')}`);
            assert(!target.resultIds.some((id) => id.startsWith(`provider:${FAST_PROVIDER}:`)), 'a disabled provider result is listed');
        }),
    );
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

// Waits until every provider but the slow one had the query and the popup handled their
// answers; the slow one holds its answer until the check releases it.
async function waitForSlowProviderOnly() {
    await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
    await waitFor('the fast provider to get the query', () => testProviders.fast.calls.length > 0);
    await idle();
}

// Section 8.1: "No results" shows only after every provider answered, with its text as its
// accessible name, and a new query hides it at once.
async function noResultsAfterProviders() {
    await withProviderQuery(QUIET_TERM, async (target) => {
        const label = findActor('kompas-no-results');
        await waitForSlowProviderOnly();
        assert(target.resultIds.join() === WEB_ID, `the quiet query listed ${listed(target)}`);
        assert(!label.visible, 'the label shows while the slow provider is still running');
        testProviders.slow.release();
        await waitFor('the No results label', () => label.visible);
        assert(label.text === 'No results', `the label reads ${label.text}`);
        const name = label.get_accessible().get_name();
        assert(name === 'No results', `the label's accessible name is ${name}`);
        target.setQuery(`${QUIET_TERM} more`);
        assert(!label.visible, 'the label stays after the query changed');
    });
}

// Section 8.1: a query whose only match is a late provider result never shows "No results",
// neither while that provider runs nor after its result arrived.
async function noResultsNotForLateResult() {
    await withProviderQuery(SLOW_ONLY_TERM, async (target) => {
        const label = findActor('kompas-no-results');
        const hidden = () => assert(!label.visible, `the label shows; ${listed(target)}`);
        const id = providerResultId(SLOW_PROVIDER, SLOW_ONLY_ID);
        await waitFor('the slow provider to hold the query', () => {
            hidden();
            return testProviders.slow.pending.length > 0;
        });
        await waitForSlowProviderOnly();
        hidden();
        testProviders.slow.release();
        await waitFor(`${id} in the results`, () => {
            hidden();
            return target.resultIds.includes(id);
        });
        await idle();
        hidden();
    });
}

// Section 5.2: each provider group shows its provider's app name right above its first row.
async function providerGroupHeaders() {
    await withProviderQuery('kompasprobe', async (target) => {
        await showBothGroups(target);
        const texts = headerNames();
        assert(texts === `${SLOW_NAME}, ${FAST_NAME}, Web`, `group headers: [${texts}]`);
        await waitForLayout(target, [SLOW_ID, FAST_ID]);
        for (const [name, id] of [[SLOW_NAME, SLOW_ID], [FAST_NAME, FAST_ID]]) {
            assertBeside(groupHeader(name), rowFor(target, id), name);
            // Section 5.10: a name wider than the heading takes a second line.
            const label = childNamed(groupHeader(name), 'kompas-group-name');
            await waitFor(`the ${name} heading to take two lines`, () => label.clutter_text.get_layout().get_line_count() === 2);
        }
    });
}

// Section 5.10: the card of the apps has no heading; the provider's card after it has one.
async function providerHeaderAfterApps() {
    await withOpenPopup(async (target) => {
        await searchFor(target, LATE_TERM, APP_ID);
        const lateId = providerResultId(FAST_PROVIDER, LATE_ID);
        await waitFor('the fast provider group', () => target.resultIds.includes(lateId));
        const first = findActor('kompas-results-list').get_first_child();
        assert(first.contains(rowFor(target, APP_ID)), `the list starts with ${first?.name}, not the card of the app row`);
        assert(childNamed(first, 'kompas-group-header') === null, 'the card of the apps has a heading');
        // The Web card has the only other heading (section 5.10).
        assert(headerNames() === `${FAST_NAME}, Web`, `group headers: [${headerNames()}]`);
        assert(groupHeader(FAST_NAME).get_parent().contains(rowFor(target, lateId)), 'the provider heading is not in the card of its rows');
    });
}

// Section 5.10: space sets each card apart from the one above it; no separator line is drawn.
async function providerGroupSpace() {
    await withProviderQuery('kompasprobe', async (target) => {
        await showBothGroups(target);
        const [first, second] = [groupHeader(SLOW_NAME), groupHeader(FAST_NAME)].map((header) => header.get_parent());
        await waitFor('the cards to be laid out', () => first.has_allocation() && second.has_allocation());
        assert(findActor('kompas-results-list').get_first_child() === first, 'the first card does not start the list');
        const gap = () => second.get_allocation_box().y1 - first.get_allocation_box().y2;
        await waitFor('space between the two cards', () => gap() > 0);
        assert(findActors('kompas-group-line').length === 0, 'a group line is drawn');
    });
}

// Section 5.2: a header shows its provider's app icon before the name, and the stand-in icon for
// an app without one, as the fast test app has an Icon key and the launch app has none.
async function providerGroupIcon() {
    await withProviderQuery('kompasprobe', async (target) => {
        await showBothGroups(target);
        const expected = Gio.DesktopAppInfo.new(FAST_PROVIDER).get_icon();
        assert(expected !== null, `${FAST_PROVIDER} has no icon to show`);
        const icon = childNamed(groupHeader(FAST_NAME), 'kompas-group-icon');
        assert(icon?.visible && icon.gicon?.equal(expected), `the ${FAST_NAME} header shows ${icon?.gicon}, not ${expected}`);
        assert(icon.get_next_sibling() === childNamed(groupHeader(FAST_NAME), 'kompas-group-text'), 'the icon is not before the name');
        const none = childNamed(groupHeader(SLOW_NAME), 'kompas-group-icon');
        assert(none?.visible && none.gicon === null && none.fallback_icon_name === 'application-x-executable', `the ${SLOW_NAME} header shows no stand-in icon`);
        const start = (name) => childNamed(groupHeader(name), 'kompas-group-name').get_transformed_position()[0];
        await waitFor('both names to start at the same x', () => Math.abs(start(FAST_NAME) - start(SLOW_NAME)) <= 0.5);
    });
}

// Section 5.2: a header's name is 1.1 times as large as a result's name.
async function providerHeaderSize() {
    await withProviderQuery('kompasprobe', async (target) => {
        await searchFor(target, 'kompasprobe', FAST_ID);
        const size = (actor) => actor.get_theme_node().get_font().get_size();
        const header = size(childNamed(groupHeader(FAST_NAME), 'kompas-group-name'));
        const row = size(childNamed(rowFor(target, FAST_ID), 'kompas-row-name'));
        assert(Math.abs(header - row * 1.1) <= row * 0.01, `the header is ${header / 1024} px, a result name ${row / 1024} px`);
    });
}

// Section 5.2: a header reads as a heading named after its provider.
async function providerHeaderAccessible() {
    await withProviderQuery('kompasprobe', async (target) => {
        await searchFor(target, 'kompasprobe', FAST_ID);
        const accessible = groupHeader(FAST_NAME).get_accessible();
        assert(accessible, 'the header has no accessible object');
        assert(accessible.get_role() === Atk.Role.HEADING, `header role: ${Atk.role_get_name(accessible.get_role())}`);
        assert(accessible.get_name() === FAST_NAME, `header accessible name: ${accessible.get_name()}`);
    });
}

// Section 5.6: Up and Down skip a header, and Up on the first row selects no header above it.
// The slow group's late header takes the selection to the top (section 8.1).
async function providerHeaderKeys() {
    await withProviderQuery('kompasprobe', async (target) => {
        await showBothGroups(target);
        const slow = target.resultIds.indexOf(SLOW_ID);
        const fast = target.resultIds.indexOf(FAST_ID);
        assert(slow === 0 && fast === 1, `results: [${target.resultIds.join(', ')}]`);
        assert(selectedRow() === slow, `row ${selectedRow()} is selected after the late header, not ${SLOW_ID}`);
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select the fast result across the header', () => selectedRow() === fast);
            tapKey(keyboard, Clutter.KEY_Up);
            await waitFor('Up to select the slow result across the header', () => selectedRow() === slow);
            tapKey(keyboard, Clutter.KEY_Up);
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select the fast result again', () => selectedRow() === fast);
        });
        const selected = findActors('kompas-group-header').filter((actor) => actor.has_style_pseudo_class('selected'));
        assert(selected.length === 0, 'a header is selected');
    });
}

function centre(actor) {
    const extents = actor.get_transformed_extents();
    return [Math.floor(extents.get_x() + extents.get_width() / 2), Math.floor(extents.get_y() + extents.get_height() / 2)];
}

// Clicks `button` where the pointer is and waits until the popup saw the release.
export async function clickAndWait(pointer, button) {
    const root = findActor('kompas-popup');
    let released = false;
    const id = root.connect('captured-event', (_actor, event) => {
        if (event.type() === Clutter.EventType.BUTTON_RELEASE) released = true;
        return Clutter.EVENT_PROPAGATE;
    });
    try {
        click(pointer, button);
        await waitFor(`button ${button} to reach the popup`, () => released);
    } finally {
        root.disconnect(id);
    }
    // Kompas defers a secondary click's action list to an idle callback of default priority.
    await idle();
}

// Section 5.11: a secondary click on a heading does nothing; launch-checks.js covers the
// primary click.
async function providerHeaderClick() {
    await withProviderQuery('kompasprobe', async (target) => {
        await showBothGroups(target);
        const header = groupHeader(FAST_NAME);
        await withPointer(async (pointer) => {
            // A pick on the row below shows the list was drawn, so the pick at the header is current.
            // The hover moves the selection there first, and the clicks must leave it.
            const fast = target.resultIds.indexOf(FAST_ID);
            await hoverUntil(pointer, rowFor(target, FAST_ID), 'the hover to select the fast result', () => selectedRow() === fast);
            const selected = selectedRow();
            const [x, y] = centre(header);
            await movePointer(pointer, x, y);
            await waitFor('the header to be under the pointer', () => global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y)?.contains(header) ?? false);
            await clickAndWait(pointer, Clutter.BUTTON_SECONDARY);
            assert(target.isOpen, 'a secondary click on a header closed the popup');
            assert(findActors('kompas-action-header').length === 0, 'a secondary click on a header showed an action list');
            assert(selectedRow() === selected, `a secondary click on a header moved the selection to row ${selectedRow()}`);
        });
        const calls = [testProviders.fast, testProviders.slow].flatMap((provider) => [...provider.activated, ...provider.launched]);
        assert(calls.length === 0, `a secondary click on a header made ${calls.length} calls`);
    });
}

export const providerChecks = [
    ['provider-results', providerResults],
    ['provider-icon-data', providerIconData],
    ['provider-slow', providerSlow],
    ['provider-subsearch', providerSubsearch],
    ['provider-activate', providerActivate],
    ['provider-disabled', providerDisabled],
    ['provider-fails', providerFails],
    ['provider-not-running', providerNotRunning],
    ['late-results-keep-rows', lateResultsKeepRows],
    ['provider-group-headers', providerGroupHeaders],
    ['provider-group-space', providerGroupSpace],
    ['provider-group-icon', providerGroupIcon],
    ['provider-header-size', providerHeaderSize],
    ['provider-header-after-apps', providerHeaderAfterApps],
    ['provider-header-accessible', providerHeaderAccessible],
    ['provider-header-keys', providerHeaderKeys],
    ['provider-header-click', providerHeaderClick],
    ['no-results-after-providers', noResultsAfterProviders],
    ['no-results-not-for-late-result', noResultsNotForLateResult],
];
