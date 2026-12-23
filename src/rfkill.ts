import type GLib from 'gi://GLib';

import { warn } from './lib/log.js';
import { ServiceProxy } from './service-proxy.js';

// NOTE: data/dbus-interfaces/org.gnome.SettingsDaemon.Rfkill.xml (GNOME Shell tag 51.2): every
// property is `b`; Kompas writes only AirplaneMode and BluetoothAirplaneMode, both readwrite.
// The name and object path are those of js/ui/status/rfkill.js (tag 51.2).
const SERVICE = {
    bus: 'session',
    name: 'org.gnome.SettingsDaemon.Rfkill',
    path: '/org/gnome/SettingsDaemon/Rfkill',
    interfaceName: 'org.gnome.SettingsDaemon.Rfkill',
} as const;

/**
 * The one proxy of the Rfkill service, which the Bluetooth and airplane mode commands share
 * (docs/architecture.md section 10.5). `extension.ts` creates it and destroys it after the
 * commands, so neither command owns it and they can be destroyed in any order.
 */
export class Rfkill {
    readonly #listeners = new Set<() => void>();
    readonly #service = new ServiceProxy(
        SERVICE,
        () => {
            for (const listener of this.#listeners) listener();
        },
        (message) => {
            warn(`rfkill: ${message}`);
        },
    );

    /** Calls `listener` whenever the service or one of its properties changes. */
    listen(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => {
            this.#listeners.delete(listener);
        };
    }

    get present(): boolean {
        return this.#service.present;
    }

    boolean(property: string): boolean | null {
        return this.#service.boolean(property);
    }

    /** As `ServiceProxy.set`. */
    set(property: string, value: GLib.Variant): Promise<void> {
        return this.#service.set(property, value);
    }

    destroy(): void {
        this.#listeners.clear();
        this.#service.destroy();
    }
}
