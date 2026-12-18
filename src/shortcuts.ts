import type Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { Binding } from './lib/accelerator.js';
import { type ExtensionEntry, schemasToScan } from './lib/extensions.js';
import { logLine } from './lib/log.js';
import {
    CUSTOM_LIST_KEY,
    customBinding,
    extensionBinding,
    MEDIA_KEYS,
    type Opened,
    openCustomShortcuts,
    openExtensionSettings,
    openGnomeSchemas,
    openPortalApps,
    openSchema,
    PORTAL_SCHEMA,
    portalAppBindings,
    schemaBindings,
} from './shortcut-sources.js';

/** GNOME's own keybindings and custom shortcuts, read only (docs/architecture.md section 5.4). */
export class GnomeShortcuts {
    readonly #onChange: () => void;
    // A plain object is the signal tracker (docs/architecture.md section 4.3).
    readonly #tracker = {};
    readonly #schemas: Opened[] = [];
    #custom: Opened[] = [];

    constructor(onChange: () => void) {
        this.#onChange = onChange;
        for (const opened of openGnomeSchemas()) {
            const { name: id, settings } = opened;
            this.#schemas.push(opened);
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
        // A custom shortcut's name and command are the user's text, so the log names its path
        // and the bindings carry no label.
        return [
            ...this.#schemas.flatMap((opened) => schemaBindings(opened, false)),
            ...this.#custom.map((opened) => customBinding(opened, false)),
        ];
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
        this.#custom = openCustomShortcuts(mediaKeys);
        for (const { settings } of this.#custom) {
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
        this.#list = openSchema(PORTAL_SCHEMA);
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
        return this.#apps.flatMap((opened) => portalAppBindings(opened, false));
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
        this.#apps = openPortalApps(this.#list);
        for (const { settings } of this.#apps) {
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
        return [...this.#opened].map(([uuid, settings]) => extensionBinding(uuid, settings));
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
