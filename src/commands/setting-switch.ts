import Gio from 'gi://Gio';

import type { CommandAction, CommandState } from '../lib/actions.js';
import { warn } from '../lib/log.js';
import {
    type BooleanStore,
    type SwitchKey,
    switchState,
    writeSwitch,
} from '../lib/setting-switch.js';
import type { SwitchTexts } from '../lib/switch-report.js';
import { releaseSettings } from '../release-settings.js';
import { SignalTracker } from '../signal-tracker.js';
import type { CommandModule } from './command.js';

// NOTE: docs/architecture.md section 10.17: opening a missing schema throws, so the source is
// asked first (https://docs.gtk.org/gio/method.SettingsSchemaSource.lookup.html).
function openSettings(schemaId: string): Gio.Settings | null {
    const schema = Gio.SettingsSchemaSource.get_default()?.lookup(schemaId, true) ?? null;
    return schema === null ? null : new Gio.Settings({ settings_schema: schema });
}

function storeOf(settings: Gio.Settings): BooleanStore {
    return {
        isWritable: (key) => settings.is_writable(key),
        getBoolean: (key) => settings.get_boolean(key),
        setBoolean: (key, value) => settings.set_boolean(key, value),
    };
}

/** A command that switches one boolean key (docs/architecture.md section 10.17). */
export abstract class SettingSwitch implements CommandModule {
    abstract readonly id: string;
    abstract readonly name: string;
    abstract readonly englishName: string;
    abstract readonly keywords: readonly string[];
    abstract readonly icon: Gio.Icon;
    abstract readonly texts: SwitchTexts;
    protected readonly tracker = new SignalTracker();
    readonly #settings: Gio.Settings | null;
    readonly #store: BooleanStore | null;
    readonly #target: SwitchKey;

    constructor(schemaId: string, target: SwitchKey) {
        this.#settings = openSettings(schemaId);
        this.#store = this.#settings === null ? null : storeOf(this.#settings);
        this.#target = target;
    }

    /** False where the hardware cannot do what the key asks for. */
    protected supported(): boolean {
        return true;
    }

    state(): CommandState | null {
        return switchState(this.#store, this.#target, this.supported());
    }

    open(changed: () => void): void {
        const settings = this.#settings;
        if (settings === null) return;
        const { key } = this.#target;
        this.tracker.connect(settings, `changed::${key}`, changed);
        this.tracker.connect(settings, `writable-changed::${key}`, changed);
    }

    close(): void {
        this.tracker.disconnectAll();
    }

    run(action: CommandAction): void {
        // A command with a state offers no other action, and nothing blocks a setting.
        if (action !== 'turn-on' && action !== 'turn-off') return;
        if (!writeSwitch(this.#store, this.#target, action))
            warn(`${this.id}: ${this.#target.key} was not written`);
    }

    destroy(): void {
        this.tracker.disconnectAll();
        releaseSettings(this.#settings);
    }
}
