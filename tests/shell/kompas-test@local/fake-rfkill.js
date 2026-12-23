// A fake org.gnome.SettingsDaemon.Rfkill with the seven properties of the two radio commands,
// typed as data/dbus-interfaces/org.gnome.SettingsDaemon.Rfkill.xml (GNOME Shell tag 51.2)
// declares them (docs/architecture.md section 10.5), on the session bus.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { ownFakeName } from './fake-service.js';
import { SET_ERROR, SET_ERROR_DETAIL } from './fake-network-manager.js';

export const RFKILL_NAME = 'org.gnome.SettingsDaemon.Rfkill';

const PATH = '/org/gnome/SettingsDaemon/Rfkill';
const PROPERTIES = 'org.freedesktop.DBus.Properties';
const BOOLEANS = ['AirplaneMode', 'HasAirplaneMode', 'HardwareAirplaneMode', 'BluetoothAirplaneMode', 'BluetoothHasAirplaneMode', 'BluetoothHardwareAirplaneMode', 'ShouldShowAirplaneMode'];
const XML = `<node><interface name="${RFKILL_NAME}">
${BOOLEANS.map((name) => `<property name="${name}" type="b" access="${name.endsWith('AirplaneMode') && !/Has|Hardware|Show/.test(name) ? 'readwrite' : 'read'}"/>`).join('\n')}
</interface></node>`;

// The fake records each Set in `fake.sets`, and in `writes` when the caller shares one with
// another fake. `refuse` answers it with an error, and `holdSet` keeps its reply. While
// `fake.holdGetAll` is set it keeps the replies to GetAll. release() sends what it keeps.
// `onSet` hears of each accepted write, as the kernel tells BlueZ of a block.
export async function startRfkill({ values = {}, refuse = false, holdSet = false, writes = [], onSet = () => {} } = {}) {
    const defaults = { AirplaneMode: false, HasAirplaneMode: true, HardwareAirplaneMode: false, BluetoothAirplaneMode: false, BluetoothHasAirplaneMode: true, BluetoothHardwareAirplaneMode: false, ShouldShowAirplaneMode: true };
    const properties = Object.fromEntries(Object.entries({ ...defaults, ...values }).map(([name, value]) => [name, new GLib.Variant('b', value)]));
    const fake = { sets: [], pending: [], holdGetAll: false, holdSet, writes };
    const connection = Gio.DBus.session;
    // Changes a property and tells of it, as a change from outside Kompas does.
    fake.change = (name, value) => {
        properties[name] = new GLib.Variant('b', value);
        connection.emit_signal(null, PATH, PROPERTIES, 'PropertiesChanged', new GLib.Variant('(sa{sv}as)', [RFKILL_NAME, { [name]: properties[name] }, []]));
    };
    const all = () => new GLib.Variant('(a{sv})', [properties]);
    const set = (parameters, invocation) => {
        const [, name, value] = parameters.deepUnpack();
        fake.sets.push({ name, type: value.get_type_string(), value: value.deepUnpack() });
        fake.writes.push(`${name} ${value.deepUnpack()}`);
        if (refuse) {
            invocation.return_dbus_error(SET_ERROR, SET_ERROR_DETAIL);
            return;
        }
        const answer = () => {
            fake.change(name, value.deepUnpack());
            onSet(name, value.deepUnpack());
            invocation.return_value(null);
        };
        if (fake.holdSet) fake.pending.push(answer);
        else answer();
    };
    // NOTE: without property functions, GDBus hands org.freedesktop.DBus.Properties calls to the
    // method function (g_dbus_connection_register_object, gio/gdbusconnection.c, GLib 2.90.2).
    const onCall = (_connection, _sender, _path, _interface, method, parameters, invocation) => {
        if (method === 'Set') set(parameters, invocation);
        else if (method !== 'GetAll') invocation.return_dbus_error(SET_ERROR, method);
        else if (fake.holdGetAll) fake.pending.push(() => invocation.return_value(all()));
        else invocation.return_value(all());
    };
    const [info] = Gio.DBusNodeInfo.new_for_xml(XML).interfaces;
    const registration = connection.register_object(PATH, info, onCall, null, null);
    fake.release = () => {
        for (const answer of fake.pending.splice(0)) answer();
    };
    const service = await ownFakeName({ name: RFKILL_NAME, unexport: () => connection.unregister_object(registration) });
    fake.stop = () => {
        fake.release();
        service.stop();
    };
    return fake;
}
