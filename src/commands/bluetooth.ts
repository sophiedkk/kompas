import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { BluezAdapters } from '../bluez-adapters.js';
import { dbusErrorName } from '../dbus.js';
import type { CommandAction, CommandState } from '../lib/actions.js';
import { bluetoothState, defaultAdapter, PowerSwitch } from '../lib/bluetooth.js';
import { splitKeywords } from '../lib/commands.js';
import { warn } from '../lib/log.js';
import type { SwitchTexts } from '../lib/switch-report.js';
import type { Rfkill } from '../rfkill.js';
import type { BlockTexts, CommandModule } from './command.js';

const ENGLISH_NAME = 'Bluetooth';
const ICON_NAME = 'bluetooth-active-symbolic';
const ENGLISH_KEYWORDS = 'wireless;headphones;headset;';

function report(message: string): void {
    warn(`bluetooth: ${message}`);
}

// An error that carries only the D-Bus error name, which is all Kompas logs.
function named(error: unknown): never {
    const failure = new Error('D-Bus call failed');
    failure.name = dbusErrorName(error);
    throw failure;
}

/**
 * Bluetooth: `BluetoothAirplaneMode` of the Rfkill service and `Powered` of the default BlueZ
 * adapter (docs/architecture.md sections 10.2 and 10.5).
 */
export class Bluetooth implements CommandModule {
    readonly id = 'bluetooth';
    // NOTE: js/ui/status/bluetooth.js (GNOME Shell tag 51.2) titles its toggle "Bluetooth".
    readonly name = _('Bluetooth');
    readonly englishName = ENGLISH_NAME;
    readonly keywords = [
        ...splitKeywords(_('wireless;headphones;headset;')),
        ...splitKeywords(ENGLISH_KEYWORDS),
    ];
    readonly icon = new Gio.ThemedIcon({ name: ICON_NAME });
    readonly texts: SwitchTexts = {
        turnedOn: _('Bluetooth on'),
        turnedOff: _('Bluetooth off'),
        couldNotTurnOn: _('Could not turn on Bluetooth'),
        couldNotTurnOff: _('Could not turn off Bluetooth'),
    };
    readonly block: BlockTexts = {
        label: _('Turned off by a hardware switch'),
        message: _('Bluetooth is turned off by a hardware switch'),
    };
    readonly #rfkill: Rfkill;
    readonly #bluez: BluezAdapters;
    readonly #power: PowerSwitch;
    readonly #unlisten: () => void;
    #changed: (() => void) | null = null;

    constructor(rfkill: Rfkill) {
        this.#rfkill = rfkill;
        this.#unlisten = rfkill.listen(() => {
            this.#changed?.();
        });
        this.#bluez = new BluezAdapters(() => {
            this.#power.adaptersChanged();
            this.#changed?.();
        }, report);
        this.#power = new PowerSwitch(
            {
                setBlocked: (blocked) =>
                    rfkill
                        .set('BluetoothAirplaneMode', new GLib.Variant('b', blocked))
                        .catch(named),
                adapter: () => {
                    const adapters = this.#bluez.adapters;
                    return adapters === null ? null : defaultAdapter(adapters);
                },
                powerOn: (path) => this.#bluez.powerOn(path).catch(named),
                now: () => GLib.get_monotonic_time() / 1000,
            },
            report,
        );
    }

    state(): CommandState | null {
        const rfkill = this.#rfkill;
        if (!rfkill.present) return null;
        return bluetoothState({
            hasAirplaneMode: rfkill.boolean('BluetoothHasAirplaneMode'),
            hardwareBlocked: rfkill.boolean('BluetoothHardwareAirplaneMode'),
            adapters: this.#bluez.adapters,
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
        this.#power.set(action === 'turn-on');
    }

    destroy(): void {
        this.#changed = null;
        this.#unlisten();
        this.#power.destroy();
        this.#bluez.destroy();
    }
}
