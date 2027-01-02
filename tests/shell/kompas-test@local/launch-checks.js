// Checks for the headings that open their app (docs/architecture.md section 5.11), served by
// the fakes in fake-providers.js.

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    FAST_PROVIDER,
    LAUNCH_ERROR,
    MANY_IDS,
    MANY_TERM,
    PROVIDER_TERM,
    providerResultId,
    testProviders,
    withProviderQuery,
} from './fake-providers.js';
import {
    APP_ID,
    HISTORY_PATH,
    KOMPAS_UUID,
    assert,
    childNamed,
    click,
    findActors,
    hoverUntil,
    idle,
    kompasLogLines,
    movePointer,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    setFixtureState,
    settings,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withOsd,
    withPointer,
    withSetting,
    withoutOsd,
} from './helpers.js';
import { clickAndWait } from './provider-checks.js';
import { snippetId, withSnippets } from './snippet-checks.js';

// The provider's app name, from the desktop file scripts/test-shell.fish writes.
const FAST_NAME = 'Kompas Test App';
const MANY_ID = providerResultId(FAST_PROVIDER, MANY_IDS[0]);
const LAUNCH_FAILED = 'LaunchSearch failed';

function headingNamed(name) {
    const heading = findActors('kompas-group-header').find((actor) => childNamed(actor, 'kompas-group-name').text === name);
    assert(heading, `no ${name} heading`);
    return heading;
}

// Lists the fast provider's 17 results for `query`, of which its card shows 5.
async function withMany(query, body) {
    await withProviderQuery(query, async (target) => {
        await searchFor(target, query, MANY_ID);
        await waitFor('the providers to answer', () => !target.searching);
        await body(target);
    });
}

// Clicks the heading and waits for the popup to close.
async function clickHeading(target, heading) {
    await withPointer(async (pointer) => {
        await hoverUntil(pointer, heading, 'the heading to show hover', () => heading.has_style_pseudo_class('hover'));
        click(pointer);
        await waitFor('the click to close the popup', () => !target.isOpen);
    });
}

function launched() {
    return testProviders.fast.launched.map(({ terms }) => terms.join(' '));
}

// Records each LaunchSearch call of the shell's session connection while `body` runs, and gives
// it `timeoutMs` in place of D-Bus's default when set, so a timeout does not take 25 seconds.
async function withLaunchCalls(timeoutMs, body) {
    const bus = Gio.DBus.session;
    const original = bus.call;
    const calls = [];
    bus.call = function (...args) {
        if (args[3] === 'LaunchSearch') {
            calls.push({ timeout: args[7], cancellable: args[8] });
            if (timeoutMs !== null) args[7] = timeoutMs;
        }
        return original.apply(this, args);
    };
    try {
        await body(calls);
    } finally {
        delete bus.call;
    }
}

// Section 5.11: a click on a provider's heading calls its LaunchSearch with the terms and a
// time, closes the popup and hides the overview.
async function launchHeadingClick() {
    Main.overview.show();
    try {
        await waitFor('the overview to show', () => Main.overview.visible && !Main.overview.animationInProgress);
        await withMany(`${MANY_TERM}  harbour`, async (target) => {
            const heading = headingNamed(FAST_NAME);
            assert(!heading.can_focus, 'the heading takes the key focus');
            await clickHeading(target, heading);
            await waitFor('LaunchSearch', () => launched().length > 0);
            const [{ terms, timestamp }] = testProviders.fast.launched;
            assert(terms.join() === `${MANY_TERM},harbour`, `LaunchSearch got [${terms.join(', ')}]`);
            assert(timestamp > 0, `LaunchSearch got the time ${timestamp}`);
            await waitFor('the overview to hide', () => !Main.overview.visible);
            assert(testProviders.fast.activated.length === 0, 'the click activated a result');
        });
    } finally {
        Main.overview.hide();
        await waitFor('the overview to hide', () => !Main.overview.visible && !Main.overview.animationInProgress);
    }
}

function savedHistory() {
    try {
        const [, bytes] = GLib.file_get_contents(HISTORY_PATH);
        return new TextDecoder().decode(bytes);
    } catch {
        return '';
    }
}

// Section 5.11: Search in ends the actions of a result, does what the heading does from the
// keyboard, and records no pick.
async function launchAction() {
    await withMany(MANY_TERM, async (target) => {
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, MANY_ID);
            tapKey(keyboard, Clutter.KEY_Tab);
            await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
            const rows = findActors('kompas-action-row');
            const labels = rows.map((row) => childNamed(row, 'kompas-action-label').text).join(', ');
            assert(labels === `Open, Search in ${FAST_NAME}`, `actions: ${labels}`);
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Search in to be selected', () => rows[1].has_style_pseudo_class('selected'));
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('the action to close the popup', () => !target.isOpen);
        });
        await waitFor('LaunchSearch', () => launched().length > 0);
        assert(launched().join() === MANY_TERM, `LaunchSearch got ${launched()}`);
        assert(testProviders.fast.activated.length === 0, 'Search in activated the result');
    });
    // A later pick writes the history, so a record of the action would be in it.
    const picked = providerResultId(FAST_PROVIDER, MANY_IDS[1]);
    await withMany(MANY_TERM, async (target) => {
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, picked);
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('the pick to close the popup', () => !target.isOpen);
        });
    });
    await waitFor('the pick to be saved', () => savedHistory().includes(`${picked}"`));
    assert(!savedHistory().includes(`${MANY_ID}"`), 'the history records Search in');
}

// Section 5.11: the heading counts the results the card leaves out, and shows nothing when
// the card lists them all.
async function launchCount() {
    await withMany(MANY_TERM, async () => {
        const heading = headingNamed(FAST_NAME);
        const more = childNamed(heading, 'kompas-group-more');
        assert(more.visible && more.text === '12 more', `the heading reads ${more.text}`);
        // Section 5.10: a screen reader reads the count with the heading, and the card's name.
        const named = heading.get_accessible().get_name();
        assert(named === `${FAST_NAME}, 12 more`, `the heading is named ${named}`);
        const card = heading.get_parent().get_accessible();
        assert(card.get_name() === FAST_NAME && card.get_role() === Atk.Role.GROUPING, `the card is ${card.get_name()} (${card.get_role()})`);
        await waitFor('the heading to be laid out', () => heading.has_allocation() && more.has_allocation());
        const bottom = (actor) => actor.get_transformed_extents().get_y() + actor.get_transformed_extents().get_height();
        assert(bottom(more) <= bottom(heading) + 0.5, `the count ends at ${bottom(more)}, the heading at ${bottom(heading)}`);
        const name = childNamed(heading, 'kompas-group-name');
        assert(name.clutter_text.get_layout().get_line_count() === 2, 'the name does not keep its two lines');
        assert(name.get_height() >= name.clutter_text.get_layout().get_pixel_size()[1], 'the count squeezes the name');
    });
    await withProviderQuery(PROVIDER_TERM, async (target) => {
        await searchFor(target, PROVIDER_TERM, providerResultId(FAST_PROVIDER, 'probe-one'));
        const more = childNamed(headingNamed(FAST_NAME), 'kompas-group-more');
        assert(!more.visible, `a card that lists all reads ${more.text}`);
    });
}

// Section 5.11: the heading of a card without an app behind it does nothing on a click, and
// the pointer gives it no hover colour, which a provider's heading gets.
async function launchPlainHeading() {
    await withSnippets([['launch-1', 'Zqlaunch note', 'Invented']], () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'Zqlaunch', snippetId('launch-1'));
            const heading = headingNamed('Snippets');
            const selected = selectedRow();
            await waitFor('the heading to be laid out', () => heading.has_allocation());
            await withPointer(async (pointer) => {
                // A plain heading is not reactive, so the pick at its centre is the actor behind it.
                const extents = heading.get_transformed_extents();
                const x = Math.floor(extents.get_x() + extents.get_width() / 2);
                const y = Math.floor(extents.get_y() + extents.get_height() / 2);
                await movePointer(pointer, x, y);
                await waitFor('the heading to be under the pointer', () => global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y)?.contains(heading) ?? false);
                await clickAndWait(pointer, Clutter.BUTTON_PRIMARY);
                assert(target.isOpen, 'a click on a plain heading closed the popup');
                assert(findActors('kompas-action-header').length === 0, 'the click showed an action list');
                assert(selectedRow() === selected, `the click moved the selection to row ${selectedRow()}`);
                assert(heading.get_theme_node().get_background_color().alpha === 0, 'a plain heading has a hover colour');
                // The provider's heading of the next search stands where this one does.
                await movePointer(pointer, 1, 1);
            });
        }),
    );
    await withMany(MANY_TERM, async () => {
        const heading = headingNamed(FAST_NAME);
        const alpha = () => heading.get_theme_node().get_background_color().alpha;
        assert(alpha() === 0, 'a heading has a background without the pointer');
        await withPointer(async (pointer) => {
            await hoverUntil(pointer, heading, 'the hover colour', () => alpha() > 0);
        });
    });
}

// Section 5.10: a narrow heading stands above its rows and still opens its app.
async function launchNarrow() {
    await withSetting(settings(), 'popup-width', new GLib.Variant('u', 30), () =>
        withMany(MANY_TERM, async (target) => {
            const heading = headingNamed(FAST_NAME);
            assert(!childNamed(heading, 'kompas-group-icon').visible, 'the heading is not narrow');
            await clickHeading(target, heading);
            await waitFor('LaunchSearch', () => launched().length > 0);
        }),
    );
}

// Section 5.11: a failed call is logged by its D-Bus error name, without the terms, and the
// OSD names the app.
async function launchFails() {
    const term = `${MANY_TERM} quayside`;
    const before = kompasLogLines(`${LAUNCH_FAILED}: ${LAUNCH_ERROR}`);
    const icon = Gio.DesktopAppInfo.new(FAST_PROVIDER).get_icon().get_names()[0];
    await withMany(term, async (target) => {
        testProviders.fast.launchMode = 'fail';
        await withOsd(`Could not open ${FAST_NAME}`, icon, async () => {
            await clickHeading(target, headingNamed(FAST_NAME));
        });
    });
    assert(kompasLogLines(`${LAUNCH_FAILED}: ${LAUNCH_ERROR}`) === before + 1, 'the failed call was not logged once');
    for (const word of ['quayside', 'secret detail']) assert(kompasLogLines(word) === 0, `a Kompas log line holds ${word}`);
}

// Section 5.11: the call keeps D-Bus's default timeout, and after a timeout only the log line
// follows.
async function launchTimesOut() {
    const before = kompasLogLines(LAUNCH_FAILED);
    await withLaunchCalls(200, async (calls) => {
        await withoutOsd(() =>
            withMany(MANY_TERM, async (target) => {
                testProviders.fast.launchMode = 'hold';
                await clickHeading(target, headingNamed(FAST_NAME));
                await waitFor('the timeout to be logged', () => kompasLogLines(LAUNCH_FAILED) === before + 1);
                await idle();
            }),
        );
        assert(calls.length === 1 && calls[0].timeout === -1, `the calls had the timeouts ${calls.map((call) => call.timeout)}`);
    });
}

// Section 5.11, with section 4.2: disable() cancels a pending LaunchSearch, which logs and
// shows nothing.
async function launchDisable() {
    const before = kompasLogLines(LAUNCH_FAILED);
    await withLaunchCalls(null, async (calls) => {
        await withoutOsd(() =>
            withMany(MANY_TERM, async (target) => {
                testProviders.fast.launchMode = 'hold';
                await clickHeading(target, headingNamed(FAST_NAME));
                await waitFor('LaunchSearch', () => testProviders.fast.held.length > 0);
                assert(!calls[0].cancellable.is_cancelled(), 'closing the popup cancelled the call');
                try {
                    await setFixtureState(KOMPAS_UUID, false);
                    assert(calls[0].cancellable.is_cancelled(), 'disable() left the call pending');
                    await idle();
                } finally {
                    await setFixtureState(KOMPAS_UUID, true);
                }
            }),
        );
    });
    assert(kompasLogLines(LAUNCH_FAILED) === before, 'disable was logged as a failure');
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Test', APP_ID);
        assert(rowFor(target, APP_ID), 'Kompas did not come back');
    });
}

export const launchChecks = [
    ['launch-heading-click', launchHeadingClick],
    ['launch-action', launchAction],
    ['launch-count', launchCount],
    ['launch-plain-heading', launchPlainHeading],
    ['launch-narrow', launchNarrow],
    ['launch-fails', launchFails],
    ['launch-times-out', launchTimesOut],
    ['launch-disable', launchDisable],
];
