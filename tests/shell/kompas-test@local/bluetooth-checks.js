// Checks for the Bluetooth command (docs/architecture.md sections 10.1, 10.2 and 10.5),
// against the fake Rfkill service and the fake BlueZ on the throwaway bus.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { BLUEZ_NAME, adapterPath, startBluez } from './fake-bluez.js';
import { SET_ERROR, SET_ERROR_DETAIL } from './fake-network-manager.js';
import {
    assert,
    childNamed,
    idle,
    kompasLogLines,
    logLines,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    waitFor,
    withKeyboard,
    withOpenPopup,
    hasOwner,
    runCommand,
} from './helpers.js';
import { withOsd, withoutOsd } from './osd-helpers.js';
import {
    BLUETOOTH,
    assertRow,
    assertUnlisted,
    badge,
    probeProxy,
    setKompasEnabled,
    waitForRow,
    withRadios,
    withRfkill,
} from './radio-helpers.js';

const BLOCK_LABEL = 'Turned off by a hardware switch';
const BLOCK_MESSAGE = 'Bluetooth is turned off by a hardware switch';
const UNBLOCK = 'BluetoothAirplaneMode false';
const BLOCK = 'BluetoothAirplaneMode true';
const power = (number) => `Powered true ${adapterPath(number)}`;

function assertWrites(writes, expected) {
    assert(JSON.stringify(writes) === JSON.stringify(expected), `the writes were ${JSON.stringify(writes)}`);
}

// Section 10.2: without the Rfkill service the command is not listed, even with BlueZ there.
async function bluetoothUnlistedWithoutRfkill() {
    const fake = await startBluez();
    try {
        await assertUnlisted(BLUETOOTH, 'without Rfkill');
    } finally {
        fake.stop();
    }
}

// Section 10.2: without BlueZ the command is not listed, and Kompas started none.
async function bluetoothUnlistedWithoutBluez() {
    assert(!hasOwner(Gio.DBus.system, BLUEZ_NAME), `${BLUEZ_NAME} has an owner without the fake`);
    await withRfkill({}, async () => {
        await assertUnlisted(BLUETOOTH, 'without BlueZ');
    });
}

// Section 10.2: without a Bluetooth rfkill switch the command is not listed.
async function bluetoothUnlistedWithoutSwitch() {
    await withRadios({ rfkill: { values: { BluetoothHasAirplaneMode: false } } }, async (radios) => {
        await assertUnlisted(BLUETOOTH, 'without a Bluetooth switch');
        await withOpenPopup(async (target) => {
            target.setQuery(BLUETOOTH.query);
            radios.rfkill.change('BluetoothHasAirplaneMode', true);
            await waitFor('Bluetooth to enter the open list', () => target.resultIds.includes(BLUETOOTH.id));
        });
    });
}

// Section 10.5: the command enters an open list when BlueZ starts and leaves it when BlueZ
// stops, and it follows a BlueZ that starts again.
async function bluetoothFollowsService() {
    await withRfkill({}, async () => {
        await withOpenPopup(async (target) => {
            target.setQuery(BLUETOOTH.query);
            for (const value of [true, false]) {
                const fake = await startBluez({ adapters: { 0: value } });
                try {
                    await waitFor('Bluetooth to enter the open list', () => target.resultIds.includes(BLUETOOTH.id));
                    await waitForRow(target, BLUETOOTH, value ? 'On' : 'Off', value ? 'Turn off' : 'Turn on');
                } finally {
                    fake.stop();
                }
                await waitFor('Bluetooth to leave the open list', () => !target.resultIds.includes(BLUETOOTH.id));
            }
        });
    });
}

// Section 10.1 and section 10.2: Enter lifts the block and then powers the adapter, shows the
// OSD and the badge says On. The row has its name and icon, and "headphones" finds it.
async function bluetoothOn() {
    await withRadios({ rfkill: { values: { BluetoothAirplaneMode: true } } }, async (radios) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, 'headphones', BLUETOOTH.id);
            await waitForRow(target, BLUETOOTH, 'Off', 'Turn on');
            const name = childNamed(rowFor(target, BLUETOOTH.id), 'kompas-row-name').text;
            assert(name === BLUETOOTH.name, `the name is "${name}"`);
            const icon = childNamed(rowFor(target, BLUETOOTH.id), 'kompas-row-icon').gicon.get_names();
            assert(icon.includes(BLUETOOTH.icon), `the row icon is [${icon.join(', ')}]`);
        });
        await withOsd('Bluetooth on', BLUETOOTH.icon, () => runCommand(BLUETOOTH));
        assertWrites(radios.writes, [UNBLOCK, power(0)]);
        const [set] = radios.bluez.sets;
        assert(set.type === 'b' && set.value === true, `Set got ${JSON.stringify(set)}`);
        await assertRow(BLUETOOTH, 'On', 'Turn off');
    });
}

// Section 10.1 and section 10.2: turning off blocks Bluetooth, writes no Powered and shows the
// OSD of the new state.
async function bluetoothOff() {
    await withRadios({ bluez: { adapters: { 0: true } } }, async (radios) => {
        await assertRow(BLUETOOTH, 'On', 'Turn off');
        await withOsd('Bluetooth off', BLUETOOTH.icon, () => runCommand(BLUETOOTH));
        assertWrites(radios.writes, [BLOCK]);
        await assertRow(BLUETOOTH, 'Off', 'Turn on');
    });
}

// Section 10.1 and section 4.7: refused writes show the failure OSD and log the D-Bus error
// names without their messages.
async function bluetoothRefused() {
    await withRadios({ rfkill: { refuse: true }, bluez: { refuse: true } }, async (radios) => {
        const blocked = `bluetooth: Set BluetoothAirplaneMode failed: ${SET_ERROR}`;
        const powered = `bluetooth: Set Powered failed: ${SET_ERROR}`;
        const before = [kompasLogLines(blocked), kompasLogLines(powered)];
        await withOsd('Could not turn on Bluetooth', BLUETOOTH.icon, () => runCommand(BLUETOOTH));
        await assertRow(BLUETOOTH, 'Off', 'Turn on');
        assertWrites(radios.writes, [UNBLOCK, power(0)]);
        assert(kompasLogLines(blocked) === before[0] + 1, 'the refused block is not logged once');
        assert(kompasLogLines(powered) === before[1] + 1, 'the refused Powered is not logged once');
        assert(logLines(SET_ERROR_DETAIL) === 0, 'the log holds the error message');
        assert(logLines('[Kompas]', 'hci') === 0, 'the log names an adapter');
    });
}

// Section 10.1 and section 10.2: a hardware switch shows Blocked and Enter writes nothing.
async function bluetoothBlocked() {
    await withRadios({ rfkill: { values: { BluetoothHardwareAirplaneMode: true } } }, async (radios) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, BLUETOOTH.query, BLUETOOTH.id);
            await waitForRow(target, BLUETOOTH, 'Blocked', BLOCK_LABEL);
            const classes = badge(target, BLUETOOTH).style_class.split(' ');
            assert(!classes.includes('default'), `the badge has the classes ${classes.join(' ')}`);
        });
        await withOsd(BLOCK_MESSAGE, BLUETOOTH.icon, () => runCommand(BLUETOOTH));
        assertWrites(radios.writes, []);
    });
}

// Section 10.2: without an adapter the command is off, and turning it on lifts the block, writes
// no Powered and says after the wait that it did not work.
async function bluetoothNoAdapter() {
    await withRadios({ bluez: { adapters: {} } }, async (radios) => {
        await assertRow(BLUETOOTH, 'Off', 'Turn on');
        await withOsd('Could not turn on Bluetooth', BLUETOOTH.icon, () => runCommand(BLUETOOTH));
        assertWrites(radios.writes, [UNBLOCK]);
    });
}

// Section 10.2: the default adapter is the highest numbered one, compared as numbers, so hci10
// gives the state and gets the write.
async function bluetoothTwoAdapters() {
    await withRadios({ bluez: { adapters: { 10: false, 9: true } } }, async (radios) => {
        await assertRow(BLUETOOTH, 'Off', 'Turn on');
        await withOsd('Bluetooth on', BLUETOOTH.icon, () => runCommand(BLUETOOTH));
        assertWrites(radios.writes, [UNBLOCK, power(10)]);
        await assertRow(BLUETOOTH, 'On', 'Turn off');
    });
}

// Section 10.5: an adapter that appears after the block was lifted is powered, within the wait.
async function bluetoothLateAdapter() {
    await withRadios({ rfkill: { values: { BluetoothAirplaneMode: true } }, bluez: { adapters: {} } }, async (radios) => {
        await withOsd('Bluetooth on', BLUETOOTH.icon, async () => {
            await runCommand(BLUETOOTH);
            await waitFor('the block to be lifted', () => radios.writes.length === 1);
            await idle();
            radios.bluez.add(1, false);
        });
        assertWrites(radios.writes, [UNBLOCK, power(1)]);
    });
}

// Section 10.5: a turn off wins over a turn on whose unblock is still waiting for its reply.
async function bluetoothOffWins() {
    await withRadios({ rfkill: { holdSet: true }, bluez: { adapters: {} } }, async (radios) => {
        await runCommand(BLUETOOTH);
        await waitFor('the fake to hold the unblock', () => radios.rfkill.pending.length === 1);
        // Something else powers an adapter, so the row offers the turn off.
        radios.bluez.add(0, true);
        await assertRow(BLUETOOTH, 'On', 'Turn off');
        await runCommand(BLUETOOTH);
        await waitFor('the fake to hold the block', () => radios.rfkill.pending.length === 2);
        radios.bluez.change(0, false);
        await assertRow(BLUETOOTH, 'Off', 'Turn on');
        radios.rfkill.release();
        // The first round trip ends after Kompas got its replies, the second after what it sent then.
        for (let trip = 0; trip < 2; trip++) await probeProxy(Gio.BusType.SYSTEM, BLUEZ_NAME, '/');
        assertWrites(radios.writes, [UNBLOCK, BLOCK]);
    });
}

// Section 10.1 and section 6.4: changes from outside Kompas, adapters that come and go among
// them, update the open row and keep it selected.
async function bluetoothFollowsProperty() {
    await withRadios({}, async (radios) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, BLUETOOTH.query, BLUETOOTH.id);
            await withKeyboard(async (keyboard) => {
                await waitForRow(target, BLUETOOTH, 'Off', 'Turn on');
                const index = await selectResult(keyboard, target, BLUETOOTH.id);
                radios.bluez.change(0, true);
                await waitForRow(target, BLUETOOTH, 'On', 'Turn off');
                radios.bluez.add(1, false);
                await waitForRow(target, BLUETOOTH, 'Off', 'Turn on');
                radios.bluez.remove(1);
                await waitForRow(target, BLUETOOTH, 'On', 'Turn off');
                radios.rfkill.change('BluetoothHardwareAirplaneMode', true);
                await waitForRow(target, BLUETOOTH, 'Blocked', BLOCK_LABEL);
                assert(target.isOpen, 'the popup closed on a state change');
                assert(selectedRow() === index, `row ${selectedRow()} is selected after the changes, expected ${index}`);
            });
        });
    });
}

// Section 4.7: a BlueZ that refuses to list its objects is logged by its error name, without the
// message, and the command is not listed.
async function bluetoothListingFails() {
    const line = `bluetooth: GetManagedObjects failed: ${SET_ERROR}`;
    const before = kompasLogLines(line);
    await withRadios({ bluez: { failListing: true } }, async () => {
        await waitFor('the refused listing to be logged', () => kompasLogLines(line) === before + 1);
        await assertUnlisted(BLUETOOTH, 'without a listing');
        assert(logLines('[Kompas]', SET_ERROR_DETAIL) === 0, 'the log holds the error message');
    });
}

// Section 10.5 and section 4.2: disable() during the listing ends every subscription on BlueZ,
// cancels the listing and logs nothing.
async function bluetoothDisableDuringCreation() {
    const proto = Gio.DBusConnection.prototype;
    const { signal_subscribe: subscribe, signal_unsubscribe: unsubscribe } = proto;
    const open = new Set();
    let owner = null;
    let fake = null;
    try {
        await setKompasEnabled(false);
        fake = await startBluez();
        // NOTE: gnome-bluetooth in the shell lists BlueZ's objects too. It asks when the name
        // appears, so the replies are held only once the probe was answered.
        await probeProxy(Gio.BusType.SYSTEM, BLUEZ_NAME, '/');
        [owner] = Gio.DBus.system.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'GetNameOwner', new GLib.Variant('(s)', [BLUEZ_NAME]), null, Gio.DBusCallFlags.NONE, -1, null).deepUnpack();
        proto.signal_subscribe = function (sender, ...rest) {
            const id = subscribe.call(this, sender, ...rest);
            if (sender === owner) open.add(id);
            return id;
        };
        proto.signal_unsubscribe = function (id) {
            open.delete(id);
            return unsubscribe.call(this, id);
        };
        fake.holdListing = true;
        const logged = kompasLogLines('bluetooth');
        await setKompasEnabled(true);
        await waitFor('Kompas to ask for the objects', () => fake.pending.length === 1);
        assert(open.size === 3, `${open.size} subscriptions on BlueZ while enabled`);
        await setKompasEnabled(false);
        assert(open.size === 0, `${open.size} subscriptions on BlueZ after disable`);
        fake.release();
        await idle();
        assert(kompasLogLines('bluetooth') === logged, 'the cancelled listing logged a line');
    } finally {
        proto.signal_subscribe = subscribe;
        proto.signal_unsubscribe = unsubscribe;
        fake?.stop();
        await setKompasEnabled(true);
    }
}

// Section 4.2: disable() during a write cancels it: no Powered follows, nothing is logged and no
// OSD shows.
async function bluetoothDisableDuringSet() {
    await withRadios({ rfkill: { holdSet: true } }, async (radios) => {
        const logged = kompasLogLines('bluetooth:');
        try {
            await withoutOsd(async () => {
                await runCommand(BLUETOOTH);
                await waitFor('the fake to hold Set', () => radios.rfkill.pending.length === 1);
                await setKompasEnabled(false);
                radios.rfkill.release();
                await idle();
            });
            assertWrites(radios.writes, [UNBLOCK]);
            assert(kompasLogLines('bluetooth:') === logged, 'the cancelled write logged a line');
        } finally {
            await setKompasEnabled(true);
        }
    });
}

export const bluetoothChecks = [
    ['bluetooth-unlisted-without-rfkill', bluetoothUnlistedWithoutRfkill],
    ['bluetooth-unlisted-without-bluez', bluetoothUnlistedWithoutBluez],
    ['bluetooth-unlisted-without-switch', bluetoothUnlistedWithoutSwitch],
    ['bluetooth-follows-service', bluetoothFollowsService],
    ['bluetooth-on', bluetoothOn],
    ['bluetooth-off', bluetoothOff],
    ['bluetooth-refused', bluetoothRefused],
    ['bluetooth-blocked', bluetoothBlocked],
    ['bluetooth-no-adapter', bluetoothNoAdapter],
    ['bluetooth-two-adapters', bluetoothTwoAdapters],
    ['bluetooth-late-adapter', bluetoothLateAdapter],
    ['bluetooth-off-wins', bluetoothOffWins],
    ['bluetooth-follows-property', bluetoothFollowsProperty],
    ['bluetooth-listing-fails', bluetoothListingFails],
    ['bluetooth-disable-during-creation', bluetoothDisableDuringCreation],
    ['bluetooth-disable-during-set', bluetoothDisableDuringSet],
];
