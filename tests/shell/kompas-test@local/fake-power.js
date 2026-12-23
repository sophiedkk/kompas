// Invented services behind the power commands (docs/architecture.md section 10.8): a session
// manager, a screen saver and the owner name of the screen shield, on the harness's own bus.
// They own their names on a connection of their own, so a check can tell them from the shell,
// whose session bus connection the other fakes share.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { startFakeService, ownFakeName } from './fake-service.js';
import { assert, waitFor } from './helpers.js';

export const SESSION_MANAGER = 'org.gnome.SessionManager';
export const SCREEN_SAVER = 'org.gnome.ScreenSaver';
export const SCREEN_SHIELD = 'org.gnome.Shell.ScreenShield';
export const REFUSED_ERROR = 'local.kompas.Error.Power';
export const REFUSED_DETAIL = 'invented power detail';

const SESSION_XML = `<node><interface name="${SESSION_MANAGER}">
<method name="Suspend"/><method name="Reboot"/><method name="Shutdown"/>
<method name="Logout"><arg type="u" direction="in"/></method>
<method name="CanSuspend"><arg type="u" direction="out"/></method>
<method name="CanReboot"><arg type="u" direction="out"/></method>
<method name="CanShutdown"><arg type="u" direction="out"/></method>
</interface></node>`;
const SAVER_XML = `<node><interface name="${SCREEN_SAVER}"><method name="Lock"/></interface></node>`;

function privateConnection() {
    const address = Gio.dbus_address_get_for_bus_sync(Gio.BusType.SESSION, null);
    const flags = Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION;
    return Gio.DBusConnection.new_for_address_sync(address, flags, null, null);
}

function busCall(method, name, type) {
    const [value] = Gio.DBus.session
        .call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', method, new GLib.Variant('(s)', [name]), new GLib.VariantType(type), Gio.DBusCallFlags.NONE, -1, null)
        .deepUnpack();
    return value;
}

export const hasOwner = (name) => busCall('NameHasOwner', name, '(b)');

// What the two fakes share: the calls they got, how each method answers and the held replies.
const power = { calls: [], behaviour: {}, can: {}, pending: [] };

function answer(method, invocation, reply = null) {
    switch (power.behaviour[method]) {
        case 'refuse':
            invocation.return_dbus_error(REFUSED_ERROR, REFUSED_DETAIL);
            break;
        // NOTE: cancel_end_session in gnome-session/gsm-manager.c (tag 51.0) ends the call with
        // a GTask's G_IO_ERROR_CANCELLED.
        case 'cancel':
            invocation.return_gerror(new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED, 'Operation was cancelled'));
            break;
        case 'hold':
            power.pending.push({ method, invocation, reply });
            break;
        default:
            invocation.return_value(reply);
    }
}

function record(method, args, invocation) {
    power.calls.push([method, ...args]);
    answer(method, invocation);
}

function canReply(method, invocation) {
    const value = power.can[method] ?? 1;
    if (value === 'fail') invocation.return_dbus_error(REFUSED_ERROR, REFUSED_DETAIL);
    else answer(method, invocation, new GLib.Variant('(u)', [value]));
}

const sessionImpl = {
    SuspendAsync: (args, invocation) => record('Suspend', args, invocation),
    RebootAsync: (args, invocation) => record('Reboot', args, invocation),
    ShutdownAsync: (args, invocation) => record('Shutdown', args, invocation),
    LogoutAsync: (args, invocation) => record('Logout', args, invocation),
    CanSuspendAsync: (_args, invocation) => canReply('CanSuspend', invocation),
    CanRebootAsync: (_args, invocation) => canReply('CanReboot', invocation),
    CanShutdownAsync: (_args, invocation) => canReply('CanShutdown', invocation),
};

let saver = null;

// The screen saver is D-Bus activatable, so the invented one owns its name before the first
// check and keeps it: no check can start the real service.
export async function startScreenSaver() {
    const connection = privateConnection();
    await startFakeService({
        name: SCREEN_SAVER,
        path: '/org/gnome/ScreenSaver',
        xml: SAVER_XML,
        impl: { LockAsync: (args, invocation) => record('Lock', args, invocation) },
        connection,
    });
    saver = connection;
}

// Starts the session manager and, unless `shield` is false, the screen shield's name. `can`
// holds the answer of each Can method, or 'fail', and `behaviour` how a method answers:
// 'refuse', 'cancel' or 'hold'. stop() releases both names.
export async function startPowerFakes({ can = {}, behaviour = {}, shield = true } = {}) {
    Object.assign(power, { calls: [], behaviour: { ...behaviour }, can: { ...can }, pending: [] });
    const connection = privateConnection();
    const session = await startFakeService({ name: SESSION_MANAGER, path: '/org/gnome/SessionManager', xml: SESSION_XML, impl: sessionImpl, connection });
    let shieldName = null;

    const fake = {
        power,
        async startShield() {
            shieldName = await ownFakeName({ name: SCREEN_SHIELD, connection, unexport: () => {} });
        },
        stopShield() {
            shieldName?.stop();
            shieldName = null;
        },
        release() {
            for (const { method, invocation, reply } of power.pending.splice(0)) {
                delete power.behaviour[method];
                answer(method, invocation, reply);
            }
        },
        // Fails unless every name a power action reaches belongs to the invented services.
        verify() {
            for (const [name, owner] of [
                [SESSION_MANAGER, connection],
                [SCREEN_SHIELD, connection],
                [SCREEN_SAVER, saver],
            ]) {
                if (name === SCREEN_SHIELD && shieldName === null) continue;
                assert(owner !== null && hasOwner(name) && busCall('GetNameOwner', name, '(s)') === owner.get_unique_name(), `${name} is not owned by the invented service`);
            }
        },
        async stop() {
            fake.release();
            fake.stopShield();
            session.stop();
            connection.close_sync(null);
            power.behaviour = {};
            await waitFor('the invented power names to be released', () => !hasOwner(SESSION_MANAGER) && !hasOwner(SCREEN_SHIELD));
        },
    };
    try {
        if (shield) await fake.startShield();
    } catch (error) {
        await fake.stop();
        throw error;
    }
    return fake;
}
