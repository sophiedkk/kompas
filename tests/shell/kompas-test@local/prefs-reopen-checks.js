// Checks for opening the preferences while their service quits (docs/architecture.md section
// 10.2). The harness keeps the service running, so each check stages the lost call itself.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { runPreferences } from './command-checks.js';
import { hasOwner } from './fake-power.js';
import { KOMPAS_UUID, PREFS_APP, PREFS_LIMIT_MS, assert, closePrefsWindows, idle, kompasLogLines, onPrefsCall, passDisplay, prefsWindows, waitFor, waitForState } from './helpers.js';
import { endPrefsProcess, prefsProcessId } from './prefs-process.js';
import { withPrefsWindow } from './settings-checks.js';

const FAILED = 'preferences: opening the window failed: org.freedesktop.DBus.Error.UnknownMethod';

// Section 10.2: a service that ends with the call unanswered is called once more, and a new
// one opens the window. A stopped process stands in for one that quits.
async function prefsReopenLost() {
    await withPrefsWindow(() => {});
    const pid = await prefsProcessId();
    assert(pid !== null, 'no preferences process');
    Gio.Subprocess.new(['kill', '-STOP', String(pid)], Gio.SubprocessFlags.NONE).wait_check(null);
    let calls = 0;
    const restore = onPrefsCall(() => (calls += 1));
    try {
        await runPreferences();
        await waitFor('the first call', () => calls === 1);
        await endPrefsProcess();
        await waitFor('the preferences window to map', () => prefsWindows().length > 0, PREFS_LIMIT_MS);
        assert(calls === 2, `${calls} calls opened the window`);
    } finally {
        restore();
        await endPrefsProcess();
        await closePrefsWindows();
    }
}

// Runs `body` while a connection without the service's object owns its name, so each call
// fails with UnknownMethod, as in a service that took its object down but still has the name.
async function withEmptyService(body) {
    await passDisplay(Gio.DBus.session);
    await endPrefsProcess();
    const address = Gio.dbus_address_get_for_bus_sync(Gio.BusType.SESSION, null);
    const flags = Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION;
    const connection = Gio.DBusConnection.new_for_address_sync(address, flags, null, null);
    const bus = ['org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus'];
    let calls = 0;
    const restore = onPrefsCall(() => (calls += 1));
    const release = async () => {
        if (!connection.is_closed()) connection.close_sync(null);
        await waitFor('the name to be free', () => !hasOwner(PREFS_APP));
    };
    try {
        connection.call_sync(...bus, 'RequestName', new GLib.Variant('(su)', [PREFS_APP, 0]), null, Gio.DBusCallFlags.NONE, -1, null);
        await body(() => calls, release);
    } finally {
        restore();
        await release();
    }
}

// Section 10.2: a second failure is logged by its D-Bus error name, and no third call follows.
async function prefsReopenFails() {
    await withEmptyService(async (calls) => {
        const before = kompasLogLines(FAILED);
        await runPreferences();
        await waitFor('the failure in the log', () => kompasLogLines(FAILED) === before + 1);
        assert(calls() === 2, `${calls()} calls before the failure was logged`);
        assert(prefsWindows().length === 0, 'a preferences window opened');
    });
}

// Records the watches the shell process puts on the preferences' name, and those it removes.
function recordWatches() {
    const { bus_watch_name: watchName, bus_unwatch_name: unwatchName } = Gio;
    const open = new Set();
    Gio.bus_watch_name = (type, name, ...rest) => {
        const id = watchName(type, name, ...rest);
        if (name === PREFS_APP) open.add(id);
        return id;
    };
    Gio.bus_unwatch_name = (id) => {
        open.delete(id);
        unwatchName(id);
    };
    const restore = () => {
        Gio.bus_watch_name = watchName;
        Gio.bus_unwatch_name = unwatchName;
    };
    return { open, restore };
}

// Section 10.2 and section 4.1: disable() ends the wait at once, and the second call never goes
// out, also not once the name is free, which is what the wait was for.
async function prefsReopenDisable() {
    await withEmptyService(async (calls, release) => {
        const before = kompasLogLines('preferences:');
        const watches = recordWatches();
        try {
            await runPreferences();
            await waitFor('the wait for the service to quit', () => watches.open.size === 1);
            assert(calls() === 1, `${calls()} calls before the wait`);
            assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
            await waitForState('inactive', ExtensionState.INACTIVE);
            assert(watches.open.size === 0, 'the wait goes on after disable()');
            let seen = false;
            const watch = Gio.DBus.session.watch_name(PREFS_APP, Gio.BusNameWatcherFlags.NONE, null, () => (seen = true));
            await release();
            await waitFor('the shell to see the free name', () => seen);
            Gio.DBus.session.unwatch_name(watch);
            await idle();
            assert(calls() === 1, `${calls()} calls after disable()`);
            assert(kompasLogLines('preferences:') === before, 'disable() logged a failure');
        } finally {
            watches.restore();
            Main.extensionManager.enableExtension(KOMPAS_UUID);
            await waitForState('active again', ExtensionState.ACTIVE);
        }
    });
}

export const prefsReopenChecks = [
    ['prefs-reopen-lost', prefsReopenLost],
    ['prefs-reopen-fails', prefsReopenFails],
    ['prefs-reopen-disable', prefsReopenDisable],
];
