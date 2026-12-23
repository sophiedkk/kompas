import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { dbusCall, dbusErrorName } from './dbus.js';
import type { AdapterTable } from './lib/bluetooth.js';
import type { Report } from './lib/contain.js';
import { isRecord } from './lib/narrow.js';

const BUS_NAME = 'org.bluez';
const ADAPTER = 'org.bluez.Adapter1';
const MANAGER = 'org.freedesktop.DBus.ObjectManager';
const PROPERTIES = 'org.freedesktop.DBus.Properties';

// `Powered` of the properties of an adapter, null when missing or not a boolean.
function powered(properties: unknown): boolean | null {
    const value = isRecord(properties) ? properties['Powered'] : null;
    return value instanceof GLib.Variant && value.is_of_type(new GLib.VariantType('b'))
        ? value.get_boolean()
        : null;
}

/**
 * The adapters of BlueZ on the system bus, followed with `GetManagedObjects` and the
 * ObjectManager and Properties signals while `org.bluez` has an owner, without starting it
 * (docs/architecture.md section 10.5).
 */
export class BluezAdapters {
    readonly #changed: () => void;
    readonly #report: Report;
    readonly #watch: number;
    // Cancels the writes, which outlive the owner they went to.
    readonly #cancellable = new Gio.Cancellable();
    readonly #table = new Map<string, boolean | null>();
    #subscriptions: number[] = [];
    // Cancels the listing of one owner.
    #listing: Gio.Cancellable | null = null;
    #listed = false;

    constructor(changed: () => void, report: Report) {
        this.#changed = changed;
        this.#report = report;
        // NOTE: GDBusObjectManagerClient (gio/gdbusobjectmanagerclient.c, GLib tag 2.90.2) has
        // no call that ends its subscriptions, so disable() could only drop the reference.
        this.#watch = Gio.bus_watch_name(
            Gio.BusType.SYSTEM,
            BUS_NAME,
            Gio.BusNameWatcherFlags.NONE,
            (connection: Gio.DBusConnection, _name: string, owner: string) => {
                this.#follow(connection, owner);
            },
            () => {
                this.#forget();
                this.#changed();
            },
        );
    }

    /** The adapters, or null until BlueZ has listed its objects. */
    get adapters(): AdapterTable | null {
        return this.#listed ? this.#table : null;
    }

    /**
     * Sets `Powered` true on the adapter at `path`. It rejects with the call's `GLib.Error`,
     * and resolves when `destroy()` cancelled it.
     */
    async powerOn(path: string): Promise<void> {
        try {
            await dbusCall({
                bus: 'system',
                name: BUS_NAME,
                path,
                interfaceName: PROPERTIES,
                method: 'Set',
                parameters: new GLib.Variant('(ssv)', [
                    ADAPTER,
                    'Powered',
                    new GLib.Variant('b', true),
                ]),
                replyType: '()',
                flags: Gio.DBusCallFlags.NO_AUTO_START,
                cancellable: this.#cancellable,
            });
        } catch (error: unknown) {
            if (!this.#cancellable.is_cancelled()) throw error;
        }
    }

    destroy(): void {
        Gio.bus_unwatch_name(this.#watch);
        this.#cancellable.cancel();
        this.#forget();
    }

    // Subscribes before it asks, so no change falls between the reply and the signals.
    #follow(connection: Gio.DBusConnection, owner: string): void {
        this.#forget();
        const subscribe = (
            iface: string,
            member: string,
            arg0: string | null,
            handle: (path: string, parameters: GLib.Variant) => void,
        ) => {
            const id = connection.signal_subscribe(
                owner,
                iface,
                member,
                null,
                arg0,
                Gio.DBusSignalFlags.NONE,
                (...[, , path, , , parameters]) => {
                    handle(path, parameters);
                    this.#changed();
                },
            );
            this.#subscriptions.push(id);
        };
        subscribe(MANAGER, 'InterfacesAdded', null, (_path, parameters) => {
            this.#added(parameters);
        });
        subscribe(MANAGER, 'InterfacesRemoved', null, (_path, parameters) => {
            this.#removed(parameters);
        });
        subscribe(PROPERTIES, 'PropertiesChanged', ADAPTER, (path, parameters) => {
            this.#properties(path, parameters);
        });
        const listing = new Gio.Cancellable();
        this.#listing = listing;
        this.#list(owner, listing).catch((error: unknown) => {
            if (!listing.is_cancelled())
                this.#report(`GetManagedObjects failed: ${dbusErrorName(error)}`);
        });
    }

    async #list(owner: string, cancellable: Gio.Cancellable): Promise<void> {
        const reply = await dbusCall({
            bus: 'system',
            name: owner,
            path: '/',
            interfaceName: MANAGER,
            method: 'GetManagedObjects',
            parameters: null,
            replyType: '(a{oa{sa{sv}}})',
            cancellable,
        });
        if (cancellable.is_cancelled()) return;
        // The reply type of the call gives this shape.
        const [objects] = reply.deepUnpack() as [Record<string, Record<string, unknown>>];
        this.#table.clear();
        for (const [path, interfaces] of Object.entries(objects)) {
            if (ADAPTER in interfaces) this.#table.set(path, powered(interfaces[ADAPTER]));
        }
        this.#listed = true;
        this.#changed();
    }

    // NOTE: the D-Bus specification, "org.freedesktop.DBus.ObjectManager": InterfacesAdded is
    // (oa{sa{sv}}) and InterfacesRemoved (oas).
    #added(parameters: GLib.Variant): void {
        if (!parameters.is_of_type(new GLib.VariantType('(oa{sa{sv}})'))) return;
        const [path, interfaces] = parameters.deepUnpack() as [string, Record<string, unknown>];
        if (ADAPTER in interfaces) this.#table.set(path, powered(interfaces[ADAPTER]));
    }

    #removed(parameters: GLib.Variant): void {
        if (!parameters.is_of_type(new GLib.VariantType('(oas)'))) return;
        const [path, interfaces] = parameters.deepUnpack() as [string, string[]];
        if (interfaces.includes(ADAPTER)) this.#table.delete(path);
    }

    #properties(path: string, parameters: GLib.Variant): void {
        if (!this.#table.has(path)) return;
        if (!parameters.is_of_type(new GLib.VariantType('(sa{sv}as)'))) return;
        const [, changed, invalidated] = parameters.deepUnpack() as [
            string,
            Record<string, unknown>,
            string[],
        ];
        if ('Powered' in changed) this.#table.set(path, powered(changed));
        else if (invalidated.includes('Powered')) this.#table.set(path, null);
    }

    // Ends everything that belongs to one owner of the name.
    #forget(): void {
        this.#listing?.cancel();
        this.#listing = null;
        for (const id of this.#subscriptions) Gio.DBus.system.signal_unsubscribe(id);
        this.#subscriptions = [];
        this.#table.clear();
        this.#listed = false;
    }
}
