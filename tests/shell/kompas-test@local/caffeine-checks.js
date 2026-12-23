// Checks for the caffeine command and the OSD of a command (docs/architecture.md sections
// 10.1, 10.2 and 10.5), against the fake session manager.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { INHIBIT_ERROR, INHIBIT_ERROR_DETAIL, SESSION_MANAGER_NAME, startSessionManager } from './fake-session-manager.js';
import {
    KOMPAS_UUID,
    assert,
    childNamed,
    kompas,
    kompasLogLines,
    listed,
    rowFor,
    rowParts,
    searchFor,
    selectResult,
    tapKey,
    waitFor,
    waitForState,
    withKeyboard,
    withOpenPopup,
    withOsd,
    withoutOsd,
} from './helpers.js';

export const CAFFEINE_ID = 'command:caffeine';
const ICON = 'preferences-desktop-screensaver-symbolic';
const IDLE_FLAG = 8;

function badgeText(target) {
    return childNamed(rowFor(target, CAFFEINE_ID), 'kompas-row-badge')?.text ?? null;
}

// Runs `body` with a fake session manager, then stops it and waits until Kompas saw it go,
// which also drops a cookie the body left (section 10.5).
export async function withSessionManager(options, body) {
    const fake = await startSessionManager(options);
    try {
        await body(fake);
    } finally {
        fake.stop();
        await withOpenPopup(async (target) => {
            target.setQuery('caffeine');
            await waitFor('caffeine to leave the list', () => !target.resultIds.includes(CAFFEINE_ID));
        });
    }
}

// Waits until the row of an open popup shows `badge` and the second line `description`.
async function assertRow(badge, description) {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'caffeine', CAFFEINE_ID);
        await waitFor(`the caffeine row to show ${badge} and ${description}`, () => badgeText(target) === badge && rowParts(target, CAFFEINE_ID).description === description);
    });
}

export async function runCaffeine() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'caffeine', CAFFEINE_ID);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, CAFFEINE_ID);
            tapKey(keyboard, Clutter.KEY_Return);
        });
        await waitFor('the popup to close after Enter', () => !target.isOpen);
    });
}

// Section 10.2: without a session manager the command is not listed, and Kompas started none.
async function caffeineUnlisted() {
    const [owned] = Gio.DBus.session.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner', new GLib.Variant('(s)', [SESSION_MANAGER_NAME]), null, Gio.DBusCallFlags.NONE, -1, null).deepUnpack();
    assert(!owned, `${SESSION_MANAGER_NAME} has an owner without the fake`);
    await withOpenPopup(async (target) => {
        target.setQuery('caffeine');
        assert(!target.resultIds.includes(CAFFEINE_ID), `caffeine is listed without a session manager, ${listed(target)}`);
    });
}

// Section 10.5: the command enters an open list when the session manager starts and leaves it
// when the manager stops.
async function caffeineFollowsService() {
    await withOpenPopup(async (target) => {
        target.setQuery('caffeine');
        const fake = await startSessionManager();
        try {
            await waitFor('caffeine to enter the open list', () => target.resultIds.includes(CAFFEINE_ID));
        } finally {
            fake.stop();
        }
        await waitFor('caffeine to leave the open list', () => !target.resultIds.includes(CAFFEINE_ID));
    });
}

// Section 10.1 and section 10.2: Enter sends Inhibit with the idle flag and a reason, shows the
// OSD, and the badge says On.
async function caffeineOn() {
    await withSessionManager({}, async (fake) => {
        await assertRow('Off', 'Turn on');
        await withOpenPopup(async (target) => {
            await searchFor(target, 'caffeine', CAFFEINE_ID);
            const icon = childNamed(rowFor(target, CAFFEINE_ID), 'kompas-row-icon').gicon.get_names();
            assert(icon.includes(ICON), `the row icon is [${icon.join(', ')}]`);
        });
        await withOsd('Caffeine on', ICON, runCaffeine);
        assert(fake.inhibits.length === 1, `${fake.inhibits.length} Inhibit calls`);
        const [{ appId, reason, flags }] = fake.inhibits;
        assert(appId === KOMPAS_UUID, `the app id is "${appId}"`);
        assert(flags === IDLE_FLAG, `the flags are ${flags}`);
        assert(reason.length > 0, 'the reason is empty');
        await assertRow('On', 'Turn off');
    });
}

// Section 10.5: turning off gives back the cookie that turning on got.
async function caffeineOff() {
    await withSessionManager({}, async (fake) => {
        await withOsd('Caffeine on', ICON, runCaffeine);
        await withOsd('Caffeine off', ICON, runCaffeine);
        const [{ cookie }] = fake.inhibits;
        assert(fake.uninhibits.join() === `${cookie}`, `Uninhibit got [${fake.uninhibits.join(', ')}], expected ${cookie}`);
        await assertRow('Off', 'Turn on');
    });
}

// Disables Kompas while `body` runs, then enables it again.
export async function whileDisabled(body) {
    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
    try {
        await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
        await body();
    } finally {
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitForState('active again', ExtensionState.ACTIVE);
    }
}

// Section 4.2 and section 10.5: disable() gives the cookie back, and the new Kompas is off.
async function caffeineDisable() {
    await withSessionManager({}, async (fake) => {
        await withOsd('Caffeine on', ICON, runCaffeine);
        const [{ cookie }] = fake.inhibits;
        await whileDisabled(() => waitFor('Uninhibit on disable', () => fake.uninhibits.includes(cookie)));
        assert(fake.uninhibits.length === 1, `Uninhibit ran ${fake.uninhibits.length} times`);
        await assertRow('Off', 'Turn on');
    });
}

// Section 10.5: a cookie that arrives after disable() is given back, and no OSD shows.
async function caffeineLateCookie() {
    await withSessionManager({ hold: true }, async (fake) => {
        await withoutOsd(async () => {
            await runCaffeine();
            await waitFor('the fake to hold Inhibit', () => fake.pending.length === 1);
            await whileDisabled(async () => {
                fake.release();
                await waitFor('Uninhibit for the late cookie', () => fake.uninhibits.includes(fake.inhibits[0].cookie));
            });
        });
    });
}

// Section 10.1 and section 4.7: a failing Inhibit shows the failure OSD, leaves the badge off
// and logs the D-Bus error name without its message.
async function caffeineFail() {
    await withSessionManager({ fail: true }, async () => {
        const named = kompasLogLines(`caffeine: Inhibit failed: ${INHIBIT_ERROR}`);
        await withOsd('Could not turn on Caffeine', ICON, runCaffeine);
        await assertRow('Off', 'Turn on');
        assert(kompasLogLines(`caffeine: Inhibit failed: ${INHIBIT_ERROR}`) === named + 1, 'the error name is not logged once');
        assert(kompasLogLines(INHIBIT_ERROR_DETAIL) === 0, 'the log holds the error message');
    });
}

export const caffeineChecks = [
    ['caffeine-unlisted', caffeineUnlisted],
    ['caffeine-follows-service', caffeineFollowsService],
    ['caffeine-on', caffeineOn],
    ['caffeine-off', caffeineOff],
    ['caffeine-disable', caffeineDisable],
    ['caffeine-late-cookie', caffeineLateCookie],
    ['caffeine-fail', caffeineFail],
];
