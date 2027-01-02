// Checks for the airplane mode command (docs/architecture.md sections 10.1, 10.2 and 10.5),
// against the fake Rfkill service on the throwaway bus.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { SET_ERROR, SET_ERROR_DETAIL } from './fake-network-manager.js';
import { RFKILL_NAME, startRfkill } from './fake-rfkill.js';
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
    runCommand,
} from './helpers.js';
import { withOsd, withoutOsd } from './osd-helpers.js';
import { AIRPLANE, assertRow, assertUnlisted, badge, probeProxy, setKompasEnabled, waitForRow, withRfkill } from './radio-helpers.js';

const BLOCK_LABEL = 'Turned on by a hardware switch';
const BLOCK_MESSAGE = 'Airplane mode is turned on by a hardware switch';
const RFKILL_PATH = '/org/gnome/SettingsDaemon/Rfkill';

// Section 10.2: without the Rfkill service the command is not listed, and Kompas started none.
async function airplaneUnlisted() {
    assert(!hasOwner(Gio.DBus.session, RFKILL_NAME), `${RFKILL_NAME} has an owner without the fake`);
    await assertUnlisted(AIRPLANE, 'without Rfkill');
}

// Section 10.5: the command enters an open list when the service starts and leaves it when it
// stops.
async function airplaneFollowsService() {
    await withOpenPopup(async (target) => {
        target.setQuery(AIRPLANE.query);
        const fake = await startRfkill();
        try {
            await waitFor('airplane mode to enter the open list', () => target.resultIds.includes(AIRPLANE.id));
        } finally {
            fake.stop();
        }
        await waitFor('airplane mode to leave the open list', () => !target.resultIds.includes(AIRPLANE.id));
    });
}

// Section 10.1 and section 10.2: Enter writes AirplaneMode true, shows the OSD and the badge
// says On. The row has its name and icon, and "flight mode" finds it.
async function airplaneOn() {
    await withRfkill({}, async (fake) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, 'flight mode', AIRPLANE.id);
            await waitForRow(target, AIRPLANE, 'Off', 'Turn on');
            const name = childNamed(rowFor(target, AIRPLANE.id), 'kompas-row-name').text;
            assert(name === AIRPLANE.name, `the name is "${name}"`);
            const icon = childNamed(rowFor(target, AIRPLANE.id), 'kompas-row-icon').gicon.get_names();
            assert(icon.includes(AIRPLANE.icon), `the row icon is [${icon.join(', ')}]`);
        });
        await withOsd('Airplane mode on', AIRPLANE.icon, () => runCommand(AIRPLANE));
        assert(JSON.stringify(fake.sets) === JSON.stringify([{ name: 'AirplaneMode', type: 'b', value: true }]), `Set got ${JSON.stringify(fake.sets)}`);
        await assertRow(AIRPLANE, 'On', 'Turn off');
    });
}

// Section 10.1 and section 10.2: turning off writes false and shows the OSD of the new state.
async function airplaneOff() {
    await withRfkill({ values: { AirplaneMode: true } }, async (fake) => {
        await assertRow(AIRPLANE, 'On', 'Turn off');
        await withOsd('Airplane mode off', AIRPLANE.icon, () => runCommand(AIRPLANE));
        assert(fake.sets.length === 1 && fake.sets[0].value === false, `Set got ${JSON.stringify(fake.sets)}`);
        await assertRow(AIRPLANE, 'Off', 'Turn on');
    });
}

// Section 10.1 and section 4.7: a refused write shows the failure OSD and logs the D-Bus error
// name without its message.
async function airplaneRefused() {
    await withRfkill({ refuse: true }, async () => {
        const line = `airplane-mode: Set AirplaneMode failed: ${SET_ERROR}`;
        const named = kompasLogLines(line);
        await withOsd('Could not turn on airplane mode', AIRPLANE.icon, () => runCommand(AIRPLANE));
        await assertRow(AIRPLANE, 'Off', 'Turn on');
        assert(kompasLogLines(line) === named + 1, 'the error name is not logged once');
        assert(logLines(SET_ERROR_DETAIL) === 0, 'the log holds the error message');
    });
}

// Section 10.1 and section 10.2: a hardware switch forces airplane mode on, so the badge says
// Blocked, the second line and the action list name the switch, and Enter writes nothing.
async function airplaneBlocked() {
    await withRfkill({ values: { AirplaneMode: true, HardwareAirplaneMode: true } }, async (fake) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, AIRPLANE.query, AIRPLANE.id);
            await waitForRow(target, AIRPLANE, 'Blocked', BLOCK_LABEL);
            const classes = badge(target, AIRPLANE).style_class.split(' ');
            assert(!classes.includes('default'), `the badge has the classes ${classes.join(' ')}`);
            await withKeyboard(async (keyboard) => {
                await selectResult(keyboard, target, AIRPLANE.id);
                tapKey(keyboard, Clutter.KEY_Tab);
                await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
                const labels = findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label').text);
                assert(actionsBeforeForget(labels, AIRPLANE.id, AIRPLANE.query).join(', ') === `${BLOCK_LABEL}, Set Alias…, Set Hotkey…, Show Preview`, `the action list shows [${labels.join(', ')}]`);
            });
        });
        await withOsd(BLOCK_MESSAGE, AIRPLANE.icon, () => runCommand(AIRPLANE));
        assert(fake.sets.length === 0, `Set got ${JSON.stringify(fake.sets)}`);
    });
}

// Section 10.2: a machine that should not show airplane mode, such as a desktop, does not list
// it, and it enters an open list when that changes.
async function airplaneShouldNotShow() {
    await withRfkill({ values: { ShouldShowAirplaneMode: false } }, async (fake) => {
        await assertUnlisted(AIRPLANE, 'with ShouldShowAirplaneMode false');
        await withOpenPopup(async (target) => {
            target.setQuery(AIRPLANE.query);
            fake.change('ShouldShowAirplaneMode', true);
            await waitFor('airplane mode to enter the open list', () => target.resultIds.includes(AIRPLANE.id));
            fake.change('HasAirplaneMode', false);
            await waitFor('airplane mode to leave the open list', () => !target.resultIds.includes(AIRPLANE.id));
        });
    });
}

// Section 10.1 and section 6.4: a change from outside Kompas updates the open row and keeps it
// selected.
async function airplaneFollowsProperty() {
    await withRfkill({}, async (fake) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, AIRPLANE.query, AIRPLANE.id);
            await withKeyboard(async (keyboard) => {
                await waitForRow(target, AIRPLANE, 'Off', 'Turn on');
                const index = await selectResult(keyboard, target, AIRPLANE.id);
                fake.change('AirplaneMode', true);
                await waitForRow(target, AIRPLANE, 'On', 'Turn off');
                fake.change('HardwareAirplaneMode', true);
                await waitForRow(target, AIRPLANE, 'Blocked', BLOCK_LABEL);
                assert(target.isOpen, 'the popup closed on a state change');
                assert(selectedRow() === index, `row ${selectedRow()} is selected after the changes, expected ${index}`);
            });
        });
    });
}

// Section 10.5 and section 4.2: disable() during the creation of the shared proxy cancels it, so
// no signal is ever connected on it and nothing is logged.
async function rfkillDisableDuringCreation() {
    const { SignalTracker } = await import(`${kompas().dir.get_uri()}/signal-tracker.js`);
    // The proxy of the Kompas that runs now may still arrive, and it is not the one under test.
    await setKompasEnabled(false);
    const original = SignalTracker.prototype.connect;
    const proxies = [];
    SignalTracker.prototype.connect = function (emitter, signal, handler) {
        if (emitter instanceof Gio.DBusProxy && emitter.g_name === RFKILL_NAME) proxies.push(signal);
        return original.call(this, emitter, signal, handler);
    };
    let fake = null;
    try {
        fake = await startRfkill();
        // NOTE: the shell has proxies of its own on Rfkill. They ask when the name appears, so
        // the replies are held only once the probe was answered.
        await probeProxy(Gio.BusType.SESSION, RFKILL_NAME, RFKILL_PATH);
        fake.holdGetAll = true;
        const logged = kompasLogLines('rfkill');
        await setKompasEnabled(true);
        await waitFor('the proxy to ask for the properties', () => fake.pending.length === 1);
        await setKompasEnabled(false);
        fake.release();
        const probe = probeProxy(Gio.BusType.SESSION, RFKILL_NAME, RFKILL_PATH);
        await waitFor('the probe to ask for the properties', () => fake.pending.length === 1);
        fake.release();
        await probe;
        await idle();
        assert(proxies.length === 0, `signals were connected on a proxy after disable: ${proxies.join(', ')}`);
        assert(kompasLogLines('rfkill') === logged, 'the cancelled creation logged a line');
    } finally {
        SignalTracker.prototype.connect = original;
        fake?.stop();
        await setKompasEnabled(true);
    }
}

// Section 4.7: the shared proxy that fails to arrive is logged by its error domain and code,
// without the message, and neither command is listed.
async function rfkillProxyFails() {
    const original = Gio.DBusProxy.new_for_bus_finish;
    let fake = null;
    try {
        fake = await startRfkill();
        await setKompasEnabled(false);
        const line = 'rfkill: proxy failed: g-io-error-quark 0';
        const before = kompasLogLines(line);
        Gio.DBusProxy.new_for_bus_finish = () => {
            throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.FAILED, THROW_MARKER);
        };
        await setKompasEnabled(true);
        await waitFor('the failed proxy to be logged', () => kompasLogLines(line) === before + 1);
        assert(logLines('[Kompas]', THROW_MARKER) === 0, 'the log holds the error message');
        await assertUnlisted(AIRPLANE, 'without its proxy');
    } finally {
        Gio.DBusProxy.new_for_bus_finish = original;
        fake?.stop();
        await setKompasEnabled(false);
        await setKompasEnabled(true);
    }
}

// Section 4.2: disable() cancels a write that waits for its reply, with no log line and no OSD.
async function airplaneDisableDuringSet() {
    await withRfkill({ holdSet: true }, async (fake) => {
        const logged = kompasLogLines('airplane-mode:');
        try {
            await withoutOsd(async () => {
                await runCommand(AIRPLANE);
                await waitFor('the fake to hold Set', () => fake.pending.length === 1);
                await setKompasEnabled(false);
                fake.release();
                await idle();
            });
            assert(kompasLogLines('airplane-mode:') === logged, 'the cancelled write logged a line');
        } finally {
            await setKompasEnabled(true);
        }
    });
}

export const airplaneChecks = [
    ['airplane-unlisted', airplaneUnlisted],
    ['airplane-follows-service', airplaneFollowsService],
    ['airplane-on', airplaneOn],
    ['airplane-off', airplaneOff],
    ['airplane-refused', airplaneRefused],
    ['airplane-blocked', airplaneBlocked],
    ['airplane-should-not-show', airplaneShouldNotShow],
    ['airplane-follows-property', airplaneFollowsProperty],
    ['airplane-disable-during-set', airplaneDisableDuringSet],
    ['rfkill-disable-during-creation', rfkillDisableDuringCreation],
    ['rfkill-proxy-fails', rfkillProxyFails],
];
