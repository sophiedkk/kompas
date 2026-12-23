import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { dbusErrorName } from '../dbus.js';
import type { CommandAction, CommandState } from '../lib/actions.js';
import { splitKeywords } from '../lib/commands.js';
import { warn } from '../lib/log.js';
import type { SwitchTexts } from '../lib/switch-report.js';
import { wifiState } from '../lib/wifi.js';
import { ServiceProxy } from '../service-proxy.js';
import type { BlockTexts, CommandModule } from './command.js';

// NOTE: introspection/org.freedesktop.NetworkManager.xml (NetworkManager tag 1.58.1):
// NetworkingEnabled, WirelessHardwareEnabled (b, read), WirelessEnabled (b, readwrite),
// RadioFlags (u, read).
const SERVICE = {
    bus: 'system',
    name: 'org.freedesktop.NetworkManager',
    path: '/org/freedesktop/NetworkManager',
    interfaceName: 'org.freedesktop.NetworkManager',
} as const;

const ENGLISH_NAME = 'Wi-Fi';
const ICON_NAME = 'network-wireless-symbolic';
const ENGLISH_KEYWORDS = 'wifi;wireless;network;internet;wlan;';

/**
 * Wi-Fi: the `WirelessEnabled` property of NetworkManager on the system bus
 * (docs/architecture.md sections 10.2 and 10.5).
 */
export class Wifi implements CommandModule {
    readonly id = 'wifi';
    readonly name = _('Wi-Fi');
    readonly englishName = ENGLISH_NAME;
    readonly keywords = [
        ...splitKeywords(_('wifi;wireless;network;internet;wlan;')),
        ...splitKeywords(ENGLISH_KEYWORDS),
    ];
    readonly icon = new Gio.ThemedIcon({ name: ICON_NAME });
    readonly texts: SwitchTexts = {
        turnedOn: _('Wi-Fi on'),
        turnedOff: _('Wi-Fi off'),
        couldNotTurnOn: _('Could not turn on Wi-Fi'),
        couldNotTurnOff: _('Could not turn off Wi-Fi'),
    };
    readonly block: BlockTexts = {
        label: _('Turned off by a hardware switch'),
        message: _('Wi-Fi is turned off by a hardware switch'),
    };
    readonly #service: ServiceProxy;
    #changed: (() => void) | null = null;

    constructor() {
        this.#service = new ServiceProxy(
            SERVICE,
            () => {
                this.#changed?.();
            },
            (message) => {
                warn(`wifi: ${message}`);
            },
        );
    }

    state(): CommandState | null {
        const service = this.#service;
        if (!service.present) return null;
        return wifiState({
            networkingEnabled: service.boolean('NetworkingEnabled'),
            radioFlags: service.uint32('RadioFlags'),
            wirelessEnabled: service.boolean('WirelessEnabled'),
            hardwareEnabled: service.boolean('WirelessHardwareEnabled'),
        });
    }

    open(changed: () => void): void {
        this.#changed = changed;
    }

    close(): void {
        this.#changed = null;
    }

    run(action: CommandAction): void {
        // A blocked command writes nothing: its OSD comes from the source's caller.
        if (action !== 'turn-on' && action !== 'turn-off') return;
        const value = new GLib.Variant('b', action === 'turn-on');
        this.#service.set('WirelessEnabled', value).catch((error: unknown) => {
            warn(`wifi: Set WirelessEnabled failed: ${dbusErrorName(error)}`);
        });
    }

    destroy(): void {
        this.#changed = null;
        this.#service.destroy();
    }
}
