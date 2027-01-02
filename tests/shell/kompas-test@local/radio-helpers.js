// What the checks of the Wi-Fi, Bluetooth and airplane mode commands share (docs/architecture.md
// section 13.2): their fake services and their rows.

import Gio from 'gi://Gio';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { startBluez } from './fake-bluez.js';
import { startNetworkManager } from './fake-network-manager.js';
import { startRfkill } from './fake-rfkill.js';
import {
    KOMPAS_UUID,
    assert,
    childNamed,
    idle,
    kompas,
    listed,
    rowFor,
    rowParts,
    searchFor,
    waitFor,
    waitForState,
    withOpenPopup,
    runCommand,
} from './helpers.js';

export const BLUETOOTH = { id: 'command:bluetooth', query: 'bluetooth', name: 'Bluetooth', icon: 'bluetooth-active-symbolic' };
export const AIRPLANE = { id: 'command:airplane-mode', query: 'airplane', name: 'Airplane Mode', icon: 'airplane-mode-symbolic' };

export function badge(target, command) {
    return childNamed(rowFor(target, command.id), 'kompas-row-badge');
}

export function waitForRow(target, command, text, description) {
    return waitFor(
        `the ${command.name} row to show ${text} and ${description}`,
        () => badge(target, command)?.text === text && rowParts(target, command.id).description === description,
    );
}

export async function assertRow(command, text, description) {
    await withOpenPopup(async (target) => {
        await searchFor(target, command.query, command.id);
        await waitForRow(target, command, text, description);
    });
}

export async function assertUnlisted(command, reason) {
    await withOpenPopup(async (target) => {
        target.setQuery(command.query);
        await idle();
        assert(!target.resultIds.includes(command.id), `${command.name} is listed ${reason}, ${listed(target)}`);
    });
}

async function waitUntilGone(command) {
    await withOpenPopup(async (target) => {
        target.setQuery(command.query);
        await waitFor(`${command.name} to leave the list`, () => !target.resultIds.includes(command.id));
    });
}

// Runs `body` with a fake Rfkill, then stops it and waits until Kompas saw it go.
export async function withRfkill(options, body) {
    const fake = await startRfkill(options);
    try {
        await body(fake);
    } finally {
        fake.stop();
        await waitUntilGone(AIRPLANE);
    }
}

// Runs `body` with a fake Rfkill and a fake BlueZ that share `writes`. As the kernel and BlueZ
// do, a Bluetooth block turns every adapter off.
export async function withRadios({ rfkill = {}, bluez = {} }, body) {
    const writes = [];
    const radios = { writes };
    radios.bluez = await startBluez({ ...bluez, writes });
    try {
        await withRfkill(
            { ...rfkill, writes, onSet: (name, value) => name === 'BluetoothAirplaneMode' && value && radios.bluez.powerAll(false) },
            async (fake) => {
                radios.rfkill = fake;
                await body(radios);
            },
        );
    } finally {
        radios.bluez.stop();
        await waitUntilGone(BLUETOOTH);
    }
}

export async function setKompasEnabled(enabled) {
    const manager = Main.extensionManager;
    assert(enabled ? manager.enableExtension(KOMPAS_UUID) : manager.disableExtension(KOMPAS_UUID), 'the shell refused the uuid');
    await waitForState(enabled ? 'active' : 'inactive', enabled ? ExtensionState.ACTIVE : ExtensionState.INACTIVE);
    assert(kompas().state !== ExtensionState.ERROR, 'Kompas is in the error state');
}

// Creates a proxy of its own and waits for it. It arrives after every reply sent before it.
export function probeProxy(bus, name, path) {
    return new Promise((resolve, reject) => {
        Gio.DBusProxy.new_for_bus(bus, Gio.DBusProxyFlags.DO_NOT_AUTO_START, null, name, path, name, null, (_source, result) => {
            try {
                resolve(Gio.DBusProxy.new_for_bus_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

export const WIFI_ID = 'command:wifi';

export const WIFI_ICON = 'network-wireless-symbolic';

export const WIFI = { id: WIFI_ID, query: 'wi-fi', name: 'Wi-Fi', icon: WIFI_ICON };

// Runs `body` with a fake NetworkManager, then stops it and waits until Kompas saw it go.
export async function withNetworkManager(options, body) {
    const fake = await startNetworkManager(options);
    try {
        await body(fake);
    } finally {
        fake.stop();
        await waitUntilGone(WIFI);
    }
}

export async function runWifi() {
    await runCommand(WIFI);
}
