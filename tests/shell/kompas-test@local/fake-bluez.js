// A fake org.bluez with an ObjectManager at / and adapters at /org/bluez/hciN, whose one
// property is Powered (doc/org.bluez.Adapter.rst, BlueZ tag 5.88; docs/architecture.md section
// 10.5). It owns the name on the throwaway bus, which is also the system bus of the shell.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { ownFakeName } from './fake-service.js';
import { SET_ERROR, SET_ERROR_DETAIL } from './fake-network-manager.js';

export const BLUEZ_NAME = 'org.bluez';

const ADAPTER = 'org.bluez.Adapter1';
const MANAGER = 'org.freedesktop.DBus.ObjectManager';
const PROPERTIES = 'org.freedesktop.DBus.Properties';
const MANAGER_XML = `<node><interface name="${MANAGER}">
<method name="GetManagedObjects"><arg type="a{oa{sa{sv}}}" direction="out"/></method>
</interface></node>`;
const ADAPTER_XML = `<node><interface name="${ADAPTER}">
<property name="Powered" type="b" access="readwrite"/>
</interface></node>`;

export function adapterPath(number) {
    return `/org/bluez/hci${number}`;
}

// `adapters` maps a number to its Powered. The fake records each Set in `fake.sets` and in
// `writes`. `refuse` answers a Set with an error, `holdSet` keeps its reply, and `failListing`
// answers GetManagedObjects with an error. While `fake.holdListing` is set it keeps the replies
// to GetManagedObjects. release() sends what it keeps.
export async function startBluez({ adapters = { 0: false }, refuse = false, holdSet = false, failListing = false, writes = [] } = {}) {
    const connection = Gio.DBus.session;
    const table = new Map();
    const fake = { sets: [], pending: [], holdListing: false, writes };
    const powered = (value) => ({ [ADAPTER]: { Powered: new GLib.Variant('b', value) } });

    // Changes Powered and tells of it, as a change from outside Kompas does.
    fake.change = (number, value) => {
        const path = adapterPath(number);
        table.get(path).value = value;
        connection.emit_signal(null, path, PROPERTIES, 'PropertiesChanged', new GLib.Variant('(sa{sv}as)', [ADAPTER, powered(value)[ADAPTER], []]));
    };
    // What BlueZ does with the adapters when rfkill blocks or unblocks them.
    fake.powerAll = (value) => {
        for (const path of table.keys()) fake.change(Number(path.split('hci')[1]), value);
    };
    const onCallAdapter = (_connection, _sender, path, _interface, method, parameters, invocation) => {
        if (method !== 'Set') {
            invocation.return_dbus_error(SET_ERROR, method);
            return;
        }
        const [, name, value] = parameters.deepUnpack();
        fake.sets.push({ path, name, type: value.get_type_string(), value: value.deepUnpack() });
        fake.writes.push(`${name} ${value.deepUnpack()} ${path}`);
        if (refuse) {
            invocation.return_dbus_error(SET_ERROR, SET_ERROR_DETAIL);
            return;
        }
        const answer = () => {
            fake.change(Number(path.split('hci')[1]), value.deepUnpack());
            invocation.return_value(null);
        };
        if (holdSet) fake.pending.push(answer);
        else answer();
    };
    const [adapterInfo] = Gio.DBusNodeInfo.new_for_xml(ADAPTER_XML).interfaces;
    fake.add = (number, value) => {
        const path = adapterPath(number);
        const registration = connection.register_object(path, adapterInfo, onCallAdapter, null, null);
        table.set(path, { value, registration });
        connection.emit_signal(null, '/', MANAGER, 'InterfacesAdded', new GLib.Variant('(oa{sa{sv}})', [path, powered(value)]));
    };
    fake.remove = (number) => {
        const path = adapterPath(number);
        connection.unregister_object(table.get(path).registration);
        table.delete(path);
        connection.emit_signal(null, '/', MANAGER, 'InterfacesRemoved', new GLib.Variant('(oas)', [path, [ADAPTER]]));
    };
    const objects = () => new GLib.Variant('(a{oa{sa{sv}}})', [Object.fromEntries([...table].map(([path, { value }]) => [path, powered(value)]))]);
    const onCallManager = (_connection, _sender, _path, _interface, _method, _parameters, invocation) => {
        const answer = () => invocation.return_value(objects());
        if (failListing) invocation.return_dbus_error(SET_ERROR, SET_ERROR_DETAIL);
        else if (fake.holdListing) fake.pending.push(answer);
        else answer();
    };
    const [managerInfo] = Gio.DBusNodeInfo.new_for_xml(MANAGER_XML).interfaces;
    const manager = connection.register_object('/', managerInfo, onCallManager, null, null);
    for (const [number, value] of Object.entries(adapters)) fake.add(Number(number), value);
    fake.release = () => {
        for (const answer of fake.pending.splice(0)) answer();
    };
    const service = await ownFakeName({
        name: BLUEZ_NAME,
        unexport: () => {
            connection.unregister_object(manager);
            for (const { registration } of table.values()) connection.unregister_object(registration);
        },
    });
    fake.stop = () => {
        fake.release();
        service.stop();
    };
    return fake;
}
