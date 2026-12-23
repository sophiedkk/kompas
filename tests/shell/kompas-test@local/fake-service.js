// A fake D-Bus service on the throwaway bus: one object behind one interface, and its well-known
// name (docs/architecture.md section 13.2). The harness starts no real service of that name.

import Gio from 'gi://Gio';

import { waitFor } from './helpers.js';

// Exports `impl` behind the interface of `xml` at `path` and owns `name`, both until stop().
// `impl` has the methods of Gio.DBusExportedObject.wrapJSObject.
export async function startFakeService({ name, path, xml, impl, connection = Gio.DBus.session }) {
    const exported = Gio.DBusExportedObject.wrapJSObject(xml, impl);
    exported.export(connection, path);
    let owned = false;
    const id = Gio.bus_own_name_on_connection(connection, name, Gio.BusNameOwnerFlags.NONE, () => {
        owned = true;
    }, null);
    const stop = () => {
        Gio.bus_unown_name(id);
        exported.unexport();
    };
    try {
        await waitFor(`the fake to own ${name}`, () => owned);
    } catch (error) {
        stop();
        throw error;
    }
    return { stop };
}
