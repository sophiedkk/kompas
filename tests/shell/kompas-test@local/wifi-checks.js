// Checks for the Wi-Fi command (docs/architecture.md sections 10.1, 10.2 and 10.5), against the
// fake NetworkManager on the throwaway bus.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { NETWORK_MANAGER_NAME, SET_ERROR, SET_ERROR_DETAIL, startNetworkManager } from './fake-network-manager.js';
import {
    THROW_MARKER,
    assert,
    childNamed,
    findActors,
    idle,
    kompas,
    kompasLogLines,
    logLines,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    actionsBeforeForget,
    hasOwner,
} from './helpers.js';
import { withOsd, withoutOsd } from './osd-helpers.js';
import {
    WIFI,
    WIFI_ICON,
    WIFI_ID,
    assertRow,
    assertUnlisted,
    badge,
    probeProxy,
    runWifi,
    setKompasEnabled,
    waitForRow,
    withNetworkManager,
} from './radio-helpers.js';

const BLOCK_LABEL = 'Turned off by a hardware switch';
const BLOCK_MESSAGE = 'Wi-Fi is turned off by a hardware switch';

// The id of the bus `connection` is on.
function busId(connection) {
    const [id] = connection.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'GetId', null, null, Gio.DBusCallFlags.NONE, -1, null).deepUnpack();
    return id;
}

// Section 10.5: the system bus of the shell is the throwaway bus, so no check reaches the host's
// NetworkManager. extension.js runs no other check when this one fails.
export async function systemBusThrowaway() {
    const system = busId(Gio.DBus.system);
    const session = busId(Gio.DBus.session);
    assert(system === session, `the system bus has the id ${system} and the throwaway bus ${session}`);
}

// Section 10.2: without NetworkManager the command is not listed, and Kompas started none.
async function wifiUnlisted() {
    assert(!hasOwner(Gio.DBus.system, NETWORK_MANAGER_NAME), `${NETWORK_MANAGER_NAME} has an owner without the fake`);
    await assertUnlisted(WIFI, 'without NetworkManager');
}

// Section 10.5: the command enters an open list when NetworkManager starts and leaves it when
// NetworkManager stops.
async function wifiFollowsService() {
    await withOpenPopup(async (target) => {
        target.setQuery('wi-fi');
        const fake = await startNetworkManager();
        try {
            await waitFor('Wi-Fi to enter the open list', () => target.resultIds.includes(WIFI_ID));
        } finally {
            fake.stop();
        }
        await waitFor('Wi-Fi to leave the open list', () => !target.resultIds.includes(WIFI_ID));
    });
}

// Section 10.1 and section 10.2: Enter writes WirelessEnabled true, shows the OSD and the badge
// says On. The row has its name and icon, and "wifi" without the hyphen finds it.
async function wifiOn() {
    await withNetworkManager({ enabled: false }, async (fake) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, 'wifi', WIFI_ID);
            await waitForRow(target, WIFI, 'Off', 'Turn on');
            const name = childNamed(rowFor(target, WIFI_ID), 'kompas-row-name').text;
            assert(name === 'Wi-Fi', `the name is "${name}"`);
            const icon = childNamed(rowFor(target, WIFI_ID), 'kompas-row-icon').gicon.get_names();
            assert(icon.includes(WIFI_ICON), `the row icon is [${icon.join(', ')}]`);
        });
        await withOsd('Wi-Fi on', WIFI_ICON, runWifi);
        assert(JSON.stringify(fake.sets) === JSON.stringify([{ name: 'WirelessEnabled', type: 'b', value: true }]), `Set got ${JSON.stringify(fake.sets)}`);
        await assertRow(WIFI, 'On', 'Turn off');
    });
}

// Section 10.1 and section 10.2: turning off writes false and shows the OSD of the new state.
async function wifiOff() {
    await withNetworkManager({}, async (fake) => {
        await assertRow(WIFI, 'On', 'Turn off');
        await withOsd('Wi-Fi off', WIFI_ICON, runWifi);
        assert(fake.sets.length === 1 && fake.sets[0].value === false, `Set got ${JSON.stringify(fake.sets)}`);
        await assertRow(WIFI, 'Off', 'Turn on');
    });
}

// Section 10.1 and section 4.7: a refused write shows the failure OSD, leaves the badge as it was
// and logs the D-Bus error name without its message.
async function wifiRefused() {
    await withNetworkManager({ enabled: false, refuse: true }, async () => {
        const line = `wifi: Set WirelessEnabled failed: ${SET_ERROR}`;
        const named = kompasLogLines(line);
        await withOsd('Could not turn on Wi-Fi', WIFI_ICON, runWifi);
        await assertRow(WIFI, 'Off', 'Turn on');
        assert(kompasLogLines(line) === named + 1, 'the error name is not logged once');
        assert(logLines(SET_ERROR_DETAIL) === 0, 'the log holds the error message');
    });
}

// Section 10.1: a blocked command shows the badge "Blocked" in the plain style, names the switch
// on its second line and in the action list, and Enter shows an OSD and writes nothing.
async function wifiBlocked() {
    await withNetworkManager({ enabled: false, hardware: false }, async (fake) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, 'wi-fi', WIFI_ID);
            await waitForRow(target, WIFI, 'Blocked', BLOCK_LABEL);
            const classes = badge(target, WIFI).style_class.split(' ');
            assert(!classes.includes('default'), `the badge has the classes ${classes.join(' ')}`);
            await withKeyboard(async (keyboard) => {
                await selectResult(keyboard, target, WIFI_ID);
                tapKey(keyboard, Clutter.KEY_Tab);
                await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
                const labels = findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label').text);
                assert(actionsBeforeForget(labels, WIFI_ID, 'wi-fi').join(', ') === `${BLOCK_LABEL}, Set Alias…, Set Hotkey…, Show Preview`, `the action list shows [${labels.join(', ')}]`);
            });
        });
        await withOsd(BLOCK_MESSAGE, WIFI_ICON, runWifi);
        assert(fake.sets.length === 0, `Set got ${JSON.stringify(fake.sets)}`);
    });
}

// Section 10.1: when a switch turns blocked during the wait, the OSD says that it did not work.
async function wifiBlockedDuringWait() {
    await withNetworkManager({ enabled: false, holdSet: true }, async (fake) => {
        await withOsd('Could not turn on Wi-Fi', WIFI_ICON, async () => {
            await runWifi();
            await waitFor('the fake to hold Set', () => fake.pending.length === 1);
            fake.change('WirelessHardwareEnabled', false);
        });
    });
}

// Section 10.2: with networking off the command leaves an open list, and it comes back.
async function wifiNetworkingOff() {
    await withNetworkManager({ networking: false }, async (fake) => {
        await assertUnlisted(WIFI, 'with networking off');
        await withOpenPopup(async (target) => {
            target.setQuery('wi-fi');
            fake.change('NetworkingEnabled', true);
            await waitFor('Wi-Fi to enter the open list', () => target.resultIds.includes(WIFI_ID));
            fake.change('NetworkingEnabled', false);
            await waitFor('Wi-Fi to leave the open list', () => !target.resultIds.includes(WIFI_ID));
        });
    });
}

// Section 10.2: without the Wi-Fi bit of RadioFlags (the other bit is mobile broadband) the
// command is not listed.
async function wifiNoRadio() {
    await withNetworkManager({ radioFlags: 2 }, async (fake) => {
        await assertUnlisted(WIFI, 'without the Wi-Fi bit');
        await withOpenPopup(async (target) => {
            target.setQuery('wi-fi');
            fake.change('RadioFlags', 3);
            await waitFor('Wi-Fi to enter the open list', () => target.resultIds.includes(WIFI_ID));
        });
    });
}

// Section 10.1 and section 6.4: a change from outside Kompas updates the open row and keeps it
// selected.
async function wifiFollowsProperty() {
    await withNetworkManager({}, async (fake) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, 'wi-fi', WIFI_ID);
            await withKeyboard(async (keyboard) => {
                await waitForRow(target, WIFI, 'On', 'Turn off');
                const index = await selectResult(keyboard, target, WIFI_ID);
                fake.change('WirelessEnabled', false);
                await waitForRow(target, WIFI, 'Off', 'Turn on');
                fake.change('WirelessHardwareEnabled', false);
                await waitForRow(target, WIFI, 'Blocked', BLOCK_LABEL);
                assert(target.isOpen, 'the popup closed on a state change');
                assert(selectedRow() === index, `row ${selectedRow()} is selected after the changes, expected ${index}`);
            });
        });
    });
}

// Section 10.5 and section 4.2: disable() during the creation of the proxy cancels it, so no
// signal is ever connected on it and nothing is logged.
async function wifiDisableDuringCreation() {
    const { SignalTracker } = await import(`${kompas().dir.get_uri()}/signal-tracker.js`);
    // The proxy of the Kompas that runs now may still arrive, and it is not the one under test.
    await setKompasEnabled(false);
    const original = SignalTracker.prototype.connect;
    const proxies = [];
    SignalTracker.prototype.connect = function (emitter, signal, handler) {
        if (emitter instanceof Gio.DBusProxy && emitter.g_name === NETWORK_MANAGER_NAME) proxies.push(signal);
        return original.call(this, emitter, signal, handler);
    };
    let fake = null;
    try {
        fake = await startNetworkManager();
        // NOTE: GIO's network monitor in the shell has a proxy of its own on NetworkManager. It
        // asks when the name appears, so the replies are held only once the probe was answered.
        await probeProxy(Gio.BusType.SYSTEM, NETWORK_MANAGER_NAME, '/org/freedesktop/NetworkManager');
        fake.holdGetAll = true;
        const logged = kompasLogLines('wifi');
        await setKompasEnabled(true);
        await waitFor('the proxy to ask for the properties', () => fake.pending.length === 1);
        await setKompasEnabled(false);
        fake.release();
        const probe = probeProxy(Gio.BusType.SYSTEM, NETWORK_MANAGER_NAME, '/org/freedesktop/NetworkManager');
        await waitFor('the probe to ask for the properties', () => fake.pending.length === 1);
        fake.release();
        await probe;
        await idle();
        assert(proxies.length === 0, `signals were connected on a proxy after disable: ${proxies.join(', ')}`);
        assert(kompasLogLines('wifi') === logged, 'the cancelled creation logged a line');
    } finally {
        SignalTracker.prototype.connect = original;
        fake?.stop();
        await setKompasEnabled(true);
    }
}

// Section 4.7: a proxy that fails to arrive is logged by its error domain and code, without the
// message, and the command is not listed.
async function wifiProxyFails() {
    const original = Gio.DBusProxy.new_for_bus_finish;
    let fake = null;
    try {
        fake = await startNetworkManager();
        await setKompasEnabled(false);
        const line = 'wifi: proxy failed: g-io-error-quark 0';
        const before = kompasLogLines(line);
        Gio.DBusProxy.new_for_bus_finish = () => {
            throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.FAILED, THROW_MARKER);
        };
        await setKompasEnabled(true);
        await waitFor('the failed proxy to be logged', () => kompasLogLines(line) === before + 1);
        assert(logLines('[Kompas]', THROW_MARKER) === 0, 'the log holds the error message');
        await assertUnlisted(WIFI, 'without its proxy');
    } finally {
        Gio.DBusProxy.new_for_bus_finish = original;
        fake?.stop();
        await setKompasEnabled(false);
        await setKompasEnabled(true);
    }
}

// Section 4.2: disable() cancels a write that waits for its reply, with no log line and no OSD.
async function wifiDisableDuringSet() {
    await withNetworkManager({ enabled: false, holdSet: true }, async (fake) => {
        const logged = kompasLogLines('wifi:');
        try {
            await withoutOsd(async () => {
                await runWifi();
                await waitFor('the fake to hold Set', () => fake.pending.length === 1);
                await setKompasEnabled(false);
                fake.release();
                await idle();
            });
            assert(kompasLogLines('wifi:') === logged, 'the cancelled write logged a line');
        } finally {
            await setKompasEnabled(true);
        }
    });
}

export const wifiChecks = [
    ['wifi-unlisted', wifiUnlisted],
    ['wifi-follows-service', wifiFollowsService],
    ['wifi-on', wifiOn],
    ['wifi-off', wifiOff],
    ['wifi-refused', wifiRefused],
    ['wifi-blocked', wifiBlocked],
    ['wifi-blocked-during-wait', wifiBlockedDuringWait],
    ['wifi-networking-off', wifiNetworkingOff],
    ['wifi-no-radio', wifiNoRadio],
    ['wifi-follows-property', wifiFollowsProperty],
    ['wifi-disable-during-creation', wifiDisableDuringCreation],
    ['wifi-proxy-fails', wifiProxyFails],
    ['wifi-disable-during-set', wifiDisableDuringSet],
];
