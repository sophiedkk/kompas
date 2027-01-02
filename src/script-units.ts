// The two calls to the systemd user manager that a run needs (docs/architecture.md section
// 10.15), as org.freedesktop.systemd1(5) declares them.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { dbusCall, dbusErrorName } from './dbus.js';
import { warn } from './lib/log.js';
import { RUNNING_STATES } from './lib/script-run.js';

const MANAGER = {
    name: 'org.freedesktop.systemd1',
    path: '/org/freedesktop/systemd1',
    interfaceName: 'org.freedesktop.systemd1.Manager',
    flags: Gio.DBusCallFlags.NO_AUTO_START,
} as const;

// ListUnitsByPatterns answers ten fields for each unit, and the first is its name.
function unitNames(reply: GLib.Variant): string[] {
    const value: unknown = reply.recursiveUnpack();
    if (!Array.isArray(value) || !Array.isArray(value[0]))
        throw new Error('ListUnitsByPatterns answered no list');
    return value[0].map((unit: unknown) => {
        if (!Array.isArray(unit) || typeof unit[0] !== 'string')
            throw new Error('ListUnitsByPatterns answered a unit without a name');
        return unit[0];
    });
}

/** The units that match `pattern` and may still run. Rejects without a user manager. */
export async function runningUnits(
    pattern: string,
    cancellable: Gio.Cancellable,
): Promise<string[]> {
    const reply = await dbusCall({
        ...MANAGER,
        method: 'ListUnitsByPatterns',
        parameters: new GLib.Variant('(asas)', [RUNNING_STATES, [pattern]]),
        replyType: '(a(ssssssouso))',
        cancellable,
    });
    return unitNames(reply);
}

/** Asks systemd to stop `unit`; a failure is logged. */
export function stopUnit(unit: string): void {
    dbusCall({
        ...MANAGER,
        method: 'StopUnit',
        parameters: new GLib.Variant('(ss)', [unit, 'replace']),
        replyType: '(o)',
        cancellable: null,
    }).catch((error: unknown) => {
        warn(`scripts: stopping a unit failed: ${dbusErrorName(error)}`);
    });
}

/** Asks systemd to stop `unit` and waits for no answer, so nothing of Kompas runs later. */
export function stopUnitAndForget(unit: string): void {
    // NOTE: GDBusConnection.call (https://docs.gtk.org/gio/method.DBusConnection.call.html):
    // with no callback the call is sent and its reply is dropped.
    Gio.DBus.session.call(
        MANAGER.name,
        MANAGER.path,
        MANAGER.interfaceName,
        'StopUnit',
        new GLib.Variant('(ss)', [unit, 'replace']),
        null,
        MANAGER.flags,
        -1,
        null,
        null,
    );
}
