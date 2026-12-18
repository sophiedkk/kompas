import Gio from 'gi://Gio';
import type GLib from 'gi://GLib';

import type { Binding } from './lib/accelerator.js';

// NOTE: docs/architecture.md section 9.2 lists these schemas; one that is not installed
// (settings-daemon may be missing) is skipped.
const SCHEMAS = [
    'org.gnome.desktop.wm.keybindings',
    'org.gnome.mutter.keybindings',
    'org.gnome.mutter.wayland.keybindings',
    'org.gnome.shell.keybindings',
    'org.gnome.settings-daemon.plugins.media-keys',
] as const;
const MEDIA_KEYS = 'org.gnome.settings-daemon.plugins.media-keys';
const CUSTOM_LIST_KEY = 'custom-keybindings';
const CUSTOM_SCHEMA = 'org.gnome.settings-daemon.plugins.media-keys.custom-keybinding';

interface Opened {
    readonly name: string;
    readonly settings: Gio.Settings;
}

function open(id: string, path?: string): Gio.Settings | null {
    const schema = Gio.SettingsSchemaSource.get_default()?.lookup(id, true) ?? null;
    if (schema === null) return null;
    return path === undefined
        ? new Gio.Settings({ settings_schema: schema })
        : new Gio.Settings({ settings_schema: schema, path });
}

function accelerators(value: GLib.Variant): string[] {
    switch (value.get_type_string()) {
        case 's':
            return [value.get_string()[0]];
        case 'as':
            return value.get_strv();
        default:
            return [];
    }
}

/** GNOME's own keybindings and custom shortcuts, read only (docs/architecture.md section 5.4). */
export class GnomeShortcuts {
    readonly #onChange: () => void;
    // A plain object is the signal tracker (docs/architecture.md section 4.3).
    readonly #tracker = {};
    readonly #schemas: Opened[] = [];
    #custom: Opened[] = [];

    constructor(onChange: () => void) {
        this.#onChange = onChange;
        for (const id of SCHEMAS) {
            const settings = open(id);
            if (settings === null) continue;
            this.#schemas.push({ name: id, settings });
            settings.connectObject(
                'changed',
                (_settings: Gio.Settings, key: string) => {
                    this.#changed(id, key);
                },
                this.#tracker,
            );
        }
        this.#openCustom();
    }

    bindings(): Binding[] {
        const found: Binding[] = [];
        for (const { name, settings } of this.#schemas) {
            for (const key of settings.settings_schema.list_keys()) {
                if (name === MEDIA_KEYS && key === CUSTOM_LIST_KEY) continue;
                found.push({
                    source: `${name} ${key}`,
                    accelerators: accelerators(settings.get_value(key)),
                });
            }
        }
        for (const { name, settings } of this.#custom) {
            // The shortcut's own name and command are the user's text, so the log names its path.
            found.push({
                source: `custom shortcut ${name}`,
                accelerators: [settings.get_string('binding')],
            });
        }
        return found;
    }

    destroy(): void {
        for (const { settings } of [...this.#schemas, ...this.#custom])
            settings.disconnectObject(this.#tracker);
        this.#schemas.length = 0;
        this.#custom = [];
    }

    #changed(id: string, key: string): void {
        if (id === MEDIA_KEYS && key === CUSTOM_LIST_KEY) this.#openCustom();
        this.#onChange();
    }

    #openCustom(): void {
        for (const { settings } of this.#custom) settings.disconnectObject(this.#tracker);
        this.#custom = [];
        const mediaKeys = this.#schemas.find((opened) => opened.name === MEDIA_KEYS)?.settings;
        if (mediaKeys === undefined) return;
        for (const path of mediaKeys.get_strv(CUSTOM_LIST_KEY)) {
            const settings = open(CUSTOM_SCHEMA, path);
            if (settings === null) continue;
            const name =
                path
                    .split('/')
                    .filter((part) => part !== '')
                    .pop() ?? path;
            this.#custom.push({ name, settings });
            settings.connectObject(
                'changed',
                () => {
                    this.#onChange();
                },
                this.#tracker,
            );
        }
    }
}
