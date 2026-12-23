import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { type Bus, dbusCall, dbusErrorName } from './dbus.js';
import type { Report } from './lib/contain.js';
import { SignalTracker } from './signal-tracker.js';

// NOTE: docs/architecture.md section 10.5: Kompas starts no service. It reads properties only,
// so the proxy subscribes to no signal of the interface.
// A union of flags is a flags value, which the types call a plain number.
const PROXY_FLAGS = (Gio.DBusProxyFlags.DO_NOT_AUTO_START |
    Gio.DBusProxyFlags.DO_NOT_CONNECT_SIGNALS) as Gio.DBusProxyFlags;

/** The object and interface whose properties a command follows. */
export interface ServiceSpec {
    readonly bus: Bus;
    readonly name: string;
    readonly path: string;
    readonly interfaceName: string;
}

/**
 * The properties of one D-Bus service (docs/architecture.md section 10.5), cached by one
 * `Gio.DBusProxy`. `changed` runs when the proxy arrives, when the service starts or stops and
 * when a property changes. Until the proxy arrives, the service counts as missing.
 */
export class ServiceProxy {
    readonly #spec: ServiceSpec;
    readonly #changed: () => void;
    readonly #report: Report;
    readonly #cancellable = new Gio.Cancellable();
    readonly #tracker = new SignalTracker();
    #proxy: Gio.DBusProxy | null = null;

    constructor(spec: ServiceSpec, changed: () => void, report: Report) {
        this.#spec = spec;
        this.#changed = changed;
        this.#report = report;
        const bus = spec.bus === 'system' ? Gio.BusType.SYSTEM : Gio.BusType.SESSION;
        Gio.DBusProxy.new_for_bus(
            bus,
            PROXY_FLAGS,
            null,
            spec.name,
            spec.path,
            spec.interfaceName,
            this.#cancellable,
            (_source, result) => {
                this.#arrived(result);
            },
        );
    }

    /** True while the proxy is there and its name has an owner. */
    get present(): boolean {
        // NOTE: GDBusProxy (https://docs.gtk.org/gio/class.DBusProxy.html, gio/gdbusproxy.c,
        // GLib tag 2.90.2) flushes the cached properties when the owner goes, and sets
        // g-name-owner for a new one only after it has loaded them again.
        return this.#proxy !== null && this.#proxy.g_name_owner !== null;
    }

    /** The cached property, or null when it is missing or not a boolean. */
    boolean(property: string): boolean | null {
        return this.#cached(property, 'b')?.get_boolean() ?? null;
    }

    /** The cached property, or null when it is missing or not a `u`. */
    uint32(property: string): number | null {
        return this.#cached(property, 'u')?.get_uint32() ?? null;
    }

    /**
     * Sets a property through `org.freedesktop.DBus.Properties`, without starting the service.
     * It rejects with the call's `GLib.Error`, and resolves when `destroy()` cancelled it.
     */
    async set(property: string, value: GLib.Variant): Promise<void> {
        const { bus, name, path, interfaceName } = this.#spec;
        try {
            await dbusCall({
                bus,
                name,
                path,
                interfaceName: 'org.freedesktop.DBus.Properties',
                method: 'Set',
                parameters: new GLib.Variant('(ssv)', [interfaceName, property, value]),
                replyType: '()',
                flags: Gio.DBusCallFlags.NO_AUTO_START,
                cancellable: this.#cancellable,
            });
        } catch (error: unknown) {
            if (!this.#cancellable.is_cancelled()) throw error;
        }
    }

    /** Cancels the creation and pending calls, disconnects and drops the proxy. */
    destroy(): void {
        this.#cancellable.cancel();
        this.#tracker.disconnectAll();
        this.#proxy = null;
    }

    #arrived(result: Gio.AsyncResult): void {
        let proxy: Gio.DBusProxy;
        try {
            proxy = Gio.DBusProxy.new_for_bus_finish(result);
        } catch (error: unknown) {
            if (!this.#cancellable.is_cancelled())
                this.#report(`proxy failed: ${dbusErrorName(error)}`);
            return;
        }
        if (this.#cancellable.is_cancelled()) return;
        this.#proxy = proxy;
        this.#tracker.connect(proxy, 'notify::g-name-owner', this.#changed);
        this.#tracker.connect(proxy, 'g-properties-changed', this.#changed);
        this.#changed();
    }

    #cached(property: string, type: string): GLib.Variant | null {
        const value = this.#proxy?.get_cached_property(property) ?? null;
        return value?.is_of_type(new GLib.VariantType(type)) === true ? value : null;
    }
}
