import Gio from 'gi://Gio';
import type GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { Binding } from './lib/accelerator.js';
import { type ExtensionEntry, extensionSource, schemasToScan } from './lib/extensions.js';
import { logLine } from './lib/log.js';
import { portalAppPath, portalBindings } from './lib/portal.js';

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

const PORTAL_SCHEMA = 'org.gnome.settings-daemon.global-shortcuts';
const PORTAL_APP_SCHEMA = 'org.gnome.settings-daemon.global-shortcuts.application';

/**
 * The shortcuts the user approved for apps through the GlobalShortcuts portal, read only
 * (docs/architecture.md sections 5.4 and 9.2).
 */
export class PortalShortcuts {
    readonly #onChange: () => void;
    // A plain object is the signal tracker (docs/architecture.md section 4.3).
    readonly #tracker = {};
    readonly #list: Gio.Settings | null;
    #apps: Opened[] = [];

    constructor(onChange: () => void) {
        this.#onChange = onChange;
        // NOTE: data/org.gnome.settings-daemon.global-shortcuts.gschema.xml.in (gnome-settings-
        // daemon tag 51.1) defines these schemas; without settings-daemon they are skipped.
        this.#list = open(PORTAL_SCHEMA);
        this.#list?.connectObject(
            'changed::applications',
            () => {
                this.#openApps();
                this.#onChange();
            },
            this.#tracker,
        );
        this.#openApps();
    }

    bindings(): Binding[] {
        // The description is app-written text, so the log names the app and shortcut ids only.
        return this.#apps.flatMap(({ name, settings }) => {
            const shortcuts: unknown = settings.get_value('shortcuts').recursiveUnpack();
            return portalBindings(name, shortcuts);
        });
    }

    destroy(): void {
        this.#list?.disconnectObject(this.#tracker);
        for (const { settings } of this.#apps) settings.disconnectObject(this.#tracker);
        this.#apps = [];
    }

    #openApps(): void {
        for (const { settings } of this.#apps) settings.disconnectObject(this.#tracker);
        this.#apps = [];
        if (this.#list === null) return;
        for (const appId of new Set(this.#list.get_strv('applications'))) {
            const path = portalAppPath(appId);
            const settings = path === null ? null : open(PORTAL_APP_SCHEMA, path);
            if (settings === null) continue;
            this.#apps.push({ name: appId, settings });
            settings.connectObject(
                'changed::shortcuts',
                () => {
                    this.#onChange();
                },
                this.#tracker,
            );
        }
    }
}

// NOTE: getSettings() in js/extensions/sharedInternals.js (GNOME Shell tag 51.2) reads a
// user extension's schemas/ folder and falls back to the default source for a system one.
function openExtensionSettings(dir: Gio.File, id: string): Gio.Settings | null {
    const schemaDir = dir.get_child('schemas');
    const defaultSource = Gio.SettingsSchemaSource.get_default();
    const path = schemaDir.get_path();
    const source =
        path !== null && schemaDir.query_exists(null)
            ? Gio.SettingsSchemaSource.new_from_directory(path, defaultSource, false)
            : defaultSource;
    const schema = source?.lookup(id, true) ?? null;
    return schema === null ? null : new Gio.Settings({ settings_schema: schema });
}

/**
 * The `as` and `s` keys of every other active extension, read only (docs/architecture.md
 * sections 5.4 and 9.2). A key that holds an accelerator is not always a keybinding.
 */
export class ExtensionShortcuts {
    readonly #ownUuid: string;
    readonly #onChange: () => void;
    // A plain object is the signal tracker (docs/architecture.md section 4.3).
    readonly #tracker = {};
    #opened = new Map<string, Gio.Settings>();
    // Each extension whose schema cannot be read is logged once per enable.
    readonly #unreadable = new Set<string>();

    constructor(ownUuid: string, onChange: () => void) {
        this.#ownUuid = ownUuid;
        this.#onChange = onChange;
        // NOTE: js/ui/extensionSystem.js (tag 51.2) emits extension-state-changed on every
        // state change of any extension, so a scan on it sees each enable and disable.
        Main.extensionManager.connectObject(
            'extension-state-changed',
            () => {
                this.#scan();
                this.#onChange();
            },
            this.#tracker,
        );
        this.#scan();
    }

    bindings(): Binding[] {
        const found: Binding[] = [];
        for (const [uuid, settings] of this.#opened) {
            found.push({
                source: extensionSource(uuid),
                accelerators: settings.settings_schema
                    .list_keys()
                    .flatMap((key) => accelerators(settings.get_value(key))),
            });
        }
        return found;
    }

    destroy(): void {
        Main.extensionManager.disconnectObject(this.#tracker);
        this.#opened.clear();
        this.#unreadable.clear();
    }

    #scan(): void {
        const manager = Main.extensionManager;
        const entries = manager.getUuids().map((uuid): ExtensionEntry => {
            const extension = manager.lookup(uuid);
            // metadata.json is the other extension's own file, so its value is narrowed later.
            const settingsSchema: unknown = extension.metadata['settings-schema'];
            return { uuid, state: extension.state, settingsSchema };
        });
        const opened = new Map<string, Gio.Settings>();
        for (const { uuid, schema } of schemasToScan(this.#ownUuid, entries)) {
            const settings = this.#opened.get(uuid) ?? this.#open(uuid, schema);
            if (settings !== null) opened.set(uuid, settings);
        }
        this.#opened = opened;
    }

    #open(uuid: string, schema: string): Gio.Settings | null {
        let settings: Gio.Settings | null = null;
        try {
            settings = openExtensionSettings(Main.extensionManager.lookup(uuid).dir, schema);
        } catch {
            // The GLib error message carries the extension's path, so the log names its uuid.
        }
        if (settings === null && !this.#unreadable.has(uuid)) {
            this.#unreadable.add(uuid);
            console.warn(logLine(`cannot read the settings schema of extension ${uuid}`));
        }
        return settings;
    }
}
