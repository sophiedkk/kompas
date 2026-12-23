// A fake org.freedesktop.NetworkManager with the four properties of the Wi-Fi command, typed as
// introspection/org.freedesktop.NetworkManager.xml (NetworkManager tag 1.58.1) declares them
// (docs/architecture.md section 10.5). It owns the name on the throwaway bus, which is also the
// system bus of the shell.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { ownFakeName } from './fake-service.js';

export const NETWORK_MANAGER_NAME = 'org.freedesktop.NetworkManager';
export const SET_ERROR = 'local.kompas.Error.Set';
export const SET_ERROR_DETAIL = 'invented secret detail of a refused write';

const PATH = '/org/freedesktop/NetworkManager';
const PROPERTIES = 'org.freedesktop.DBus.Properties';
const XML = `<node><interface name="${NETWORK_MANAGER_NAME}">
<property name="NetworkingEnabled" type="b" access="read"/>
<property name="WirelessEnabled" type="b" access="readwrite"/>
<property name="WirelessHardwareEnabled" type="b" access="read"/>
<property name="RadioFlags" type="u" access="read"/>
</interface></node>`;

// The fake records each Set. `refuse` answers it with an error, and `holdSet` keeps its reply.
// While `fake.holdGetAll` is set it keeps the replies to GetAll. release() sends what it keeps.
export async function startNetworkManager({ networking = true, enabled = true, hardware = true, radioFlags = 1, refuse = false, holdSet = false } = {}) {
    const values = {
        NetworkingEnabled: new GLib.Variant('b', networking),
        WirelessEnabled: new GLib.Variant('b', enabled),
        WirelessHardwareEnabled: new GLib.Variant('b', hardware),
        RadioFlags: new GLib.Variant('u', radioFlags),
    };
    const fake = { sets: [], pending: [], holdGetAll: false };
    const connection = Gio.DBus.session;
    // Changes a property and tells of it, as a change from outside Kompas does.
    fake.change = (name, value) => {
        values[name] = new GLib.Variant(values[name].get_type_string(), value);
        connection.emit_signal(null, PATH, PROPERTIES, 'PropertiesChanged', new GLib.Variant('(sa{sv}as)', [NETWORK_MANAGER_NAME, { [name]: values[name] }, []]));
    };
    const all = () => new GLib.Variant('(a{sv})', [values]);
    const set = (parameters, invocation) => {
        const [, name, value] = parameters.deepUnpack();
        fake.sets.push({ name, type: value.get_type_string(), value: value.deepUnpack() });
        if (refuse) {
            invocation.return_dbus_error(SET_ERROR, SET_ERROR_DETAIL);
            return;
        }
        const answer = () => invocation.return_value(null);
        if (holdSet) {
            fake.pending.push(answer);
            return;
        }
        fake.change(name, value.deepUnpack());
        answer();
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
    const service = await ownFakeName({ name: NETWORK_MANAGER_NAME, unexport: () => connection.unregister_object(registration) });
    fake.stop = () => {
        fake.release();
        service.stop();
    };
    return fake;
}
