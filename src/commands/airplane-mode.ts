import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { dbusErrorName } from '../dbus.js';
import type { CommandAction, CommandState } from '../lib/actions.js';
import { airplaneState } from '../lib/airplane.js';
import { splitKeywords } from '../lib/commands.js';
import { warn } from '../lib/log.js';
import type { SwitchTexts } from '../lib/switch-report.js';
import type { Rfkill } from '../rfkill.js';
import type { BlockTexts, CommandModule } from './command.js';

const ENGLISH_NAME = 'Airplane Mode';
const ICON_NAME = 'airplane-mode-symbolic';
const ENGLISH_KEYWORDS = 'flight mode;aeroplane;offline;wireless;radio;';

/**
 * Airplane mode: the `AirplaneMode` property of the Rfkill service (docs/architecture.md
 * sections 10.2 and 10.5).
 */
export class AirplaneMode implements CommandModule {
    readonly id = 'airplane-mode';
    // NOTE: js/ui/status/rfkill.js (GNOME Shell tag 51.2) titles its toggle "Airplane Mode".
    readonly name = _('Airplane Mode');
    readonly englishName = ENGLISH_NAME;
    readonly keywords = [
        ...splitKeywords(_('flight mode;aeroplane;offline;wireless;radio;')),
        ...splitKeywords(ENGLISH_KEYWORDS),
    ];
    readonly icon = new Gio.ThemedIcon({ name: ICON_NAME });
    readonly texts: SwitchTexts = {
        turnedOn: _('Airplane mode on'),
        turnedOff: _('Airplane mode off'),
        couldNotTurnOn: _('Could not turn on airplane mode'),
        couldNotTurnOff: _('Could not turn off airplane mode'),
    };
    // A hardware switch forces airplane mode on, not off.
    readonly block: BlockTexts = {
        label: _('Turned on by a hardware switch'),
        message: _('Airplane mode is turned on by a hardware switch'),
    };
    readonly #rfkill: Rfkill;
    readonly #unlisten: () => void;
    #changed: (() => void) | null = null;

    constructor(rfkill: Rfkill) {
        this.#rfkill = rfkill;
        this.#unlisten = rfkill.listen(() => {
            this.#changed?.();
        });
    }

    state(): CommandState | null {
        const rfkill = this.#rfkill;
        if (!rfkill.present) return null;
        return airplaneState({
            hasAirplaneMode: rfkill.boolean('HasAirplaneMode'),
            shouldShow: rfkill.boolean('ShouldShowAirplaneMode'),
            airplaneMode: rfkill.boolean('AirplaneMode'),
            hardwareBlocked: rfkill.boolean('HardwareAirplaneMode'),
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
        this.#rfkill.set('AirplaneMode', value).catch((error: unknown) => {
            warn(`airplane-mode: Set AirplaneMode failed: ${dbusErrorName(error)}`);
        });
    }

    destroy(): void {
        this.#changed = null;
        this.#unlisten();
    }
}
