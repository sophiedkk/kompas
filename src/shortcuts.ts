import type Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { Binding } from './lib/accelerator.js';
import { type ExtensionEntry, schemasToScan } from './lib/extensions.js';
import { warn } from './lib/log.js';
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
    releaseOpened,
    schemaBindings,
} from './shortcut-sources.js';
import { SignalTracker } from './signal-tracker.js';
import { releaseSettings } from './release-settings.js';

/** What `KompasExtension` needs of a watcher: its bindings now, and an end to its signals. */
export interface ShortcutWatcher {
    bindings(): Binding[];
    destroy(): void;
}

/**
 * The child settings a watcher reopens, with a tracker for their signals alone
 * (docs/architecture.md section 4.3), so a reopen disconnects only them.
 */
class ChildSettings {
    readonly #tracker = new SignalTracker();
    #opened: Opened[] = [];

    get opened(): readonly Opened[] {
        return this.#opened;
    }

    replace(
        opened: Opened[],
        signal: 'changed' | 'changed::shortcuts',
        onChange: () => void,
    ): void {
        this.clear();
        this.#opened = opened;
        for (const { settings } of opened) {
            this.#tracker.connect(settings, signal, () => {
                onChange();
            });
        }
    }

    clear(): void {
        this.#tracker.disconnectAll();
        releaseOpened(this.#opened);
        this.#opened = [];
    }
}

/** GNOME's own keybindings and custom shortcuts, read only (docs/architecture.md section 5.4). */
export class GnomeShortcuts {
    readonly #onChange: () => void;
    readonly #tracker = new SignalTracker();
    readonly #schemas: Opened[] = [];
    readonly #custom = new ChildSettings();

    constructor(onChange: () => void) {
        this.#onChange = onChange;
        for (const opened of openGnomeSchemas()) {
            const { name: id, settings } = opened;
            this.#schemas.push(opened);
            this.#tracker.connect(settings, 'changed', (_settings, key) => {
                this.#changed(id, key);
            });
        }
        this.#openCustom();
    }

    bindings(): Binding[] {
        // A custom shortcut's name and command are the user's text, so the log names its path
        // and the bindings carry no label.
        return [
            ...this.#schemas.flatMap((opened) => schemaBindings(opened, false)),
            ...this.#custom.opened.map((opened) => customBinding(opened, false)),
        ];
    }

    destroy(): void {
        this.#tracker.disconnectAll();
        this.#custom.clear();
        releaseOpened(this.#schemas);
        this.#schemas.length = 0;
    }

    #changed(id: string, key: string): void {
        if (id === MEDIA_KEYS && key === CUSTOM_LIST_KEY) this.#openCustom();
        this.#onChange();
    }

    #openCustom(): void {
        const mediaKeys = this.#schemas.find((opened) => opened.name === MEDIA_KEYS)?.settings;
        this.#custom.replace(
            mediaKeys === undefined ? [] : openCustomShortcuts(mediaKeys),
            'changed',
            this.#onChange,
        );
    }
}

/**
 * The shortcuts the user approved for apps through the GlobalShortcuts portal, read only
 * (docs/architecture.md sections 5.4 and 9.2).
 */
export class PortalShortcuts {
    readonly #onChange: () => void;
    readonly #tracker = new SignalTracker();
    readonly #list: Gio.Settings | null;
    readonly #apps = new ChildSettings();

    constructor(onChange: () => void) {
        this.#onChange = onChange;
        this.#list = openSchema(PORTAL_SCHEMA);
        if (this.#list !== null) {
            this.#tracker.connect(this.#list, 'changed::applications', () => {
                this.#openApps();
                this.#onChange();
            });
        }
        this.#openApps();
    }

    bindings(): Binding[] {
        return this.#apps.opened.flatMap((opened) => portalAppBindings(opened, false));
    }

    destroy(): void {
        this.#tracker.disconnectAll();
        this.#apps.clear();
        releaseSettings(this.#list);
    }

    #openApps(): void {
        this.#apps.replace(
            this.#list === null ? [] : openPortalApps(this.#list),
            'changed::shortcuts',
            this.#onChange,
        );
    }
}

/**
 * The `as` and `s` keys of every other active extension, read only (docs/architecture.md
 * sections 5.4 and 9.2). A key that holds an accelerator is not always a keybinding.
 */
export class ExtensionShortcuts {
    readonly #ownUuid: string;
    readonly #onChange: () => void;
    readonly #tracker = new SignalTracker();
    #opened = new Map<string, Gio.Settings>();
    // Each extension whose schema cannot be read is logged once per enable.
    readonly #unreadable = new Set<string>();

    constructor(ownUuid: string, onChange: () => void) {
        this.#ownUuid = ownUuid;
        this.#onChange = onChange;
        // NOTE: js/ui/extensionSystem.js (tag 51.2) emits extension-state-changed on every
        // state change of any extension, so a scan on it sees each enable and disable.
        this.#tracker.connectToEmitter(Main.extensionManager, 'extension-state-changed', () => {
            this.#scan();
            this.#onChange();
        });
        this.#scan();
    }

    bindings(): Binding[] {
        return [...this.#opened].map(([uuid, settings]) => extensionBinding(uuid, settings));
    }

    destroy(): void {
        this.#tracker.disconnectAll();
        releaseSettings(...this.#opened.values());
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
        for (const [uuid, settings] of this.#opened)
            if (!opened.has(uuid)) releaseSettings(settings);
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
            warn(`cannot read the settings schema of extension ${uuid}`);
        }
        return settings;
    }
}
