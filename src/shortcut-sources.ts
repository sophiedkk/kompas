// Reads the keybindings that Kompas's shortcut can clash with. Both the shell and the
// preferences process load this module, so it imports Gio and GLib only
// (docs/architecture.md sections 9.2 and 12.2).
import Gio from 'gi://Gio';
import type GLib from 'gi://GLib';

import type { Binding } from './lib/accelerator.js';
import { extensionSource } from './lib/extensions.js';
import { portalAppPath, portalBindings } from './lib/portal.js';
import { releaseSettings } from './release-settings.js';

// NOTE: docs/architecture.md section 9.2 lists these schemas; one that is not installed
// (settings-daemon may be missing) is skipped.
export const GNOME_SCHEMAS = [
    'org.gnome.desktop.wm.keybindings',
    'org.gnome.mutter.keybindings',
    'org.gnome.mutter.wayland.keybindings',
    'org.gnome.shell.keybindings',
    'org.gnome.settings-daemon.plugins.media-keys',
] as const;
export const MEDIA_KEYS = 'org.gnome.settings-daemon.plugins.media-keys';
export const CUSTOM_LIST_KEY = 'custom-keybindings';
const CUSTOM_SCHEMA = 'org.gnome.settings-daemon.plugins.media-keys.custom-keybinding';

// NOTE: data/org.gnome.settings-daemon.global-shortcuts.gschema.xml.in (gnome-settings-
// daemon tag 51.1) defines these schemas; without settings-daemon they are skipped.
export const PORTAL_SCHEMA = 'org.gnome.settings-daemon.global-shortcuts';
const PORTAL_APP_SCHEMA = 'org.gnome.settings-daemon.global-shortcuts.application';

/** An opened schema and the name a binding read from it carries. */
export interface Opened {
    readonly name: string;
    readonly settings: Gio.Settings;
}

/** Opens an installed schema, or returns null when it is not installed. */
export function openSchema(id: string, path?: string): Gio.Settings | null {
    const schema = Gio.SettingsSchemaSource.get_default()?.lookup(id, true) ?? null;
    if (schema === null) return null;
    return path === undefined
        ? new Gio.Settings({ settings_schema: schema })
        : new Gio.Settings({ settings_schema: schema, path });
}

/** Lets go of what the functions below open. */
export function releaseOpened(opened: readonly Opened[]): void {
    releaseSettings(...opened.map(({ settings }) => settings));
}

/** The accelerators of an `s` or `as` value; any other type holds none. */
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

/** Opens each installed GNOME keybinding schema of section 9.2. */
export function openGnomeSchemas(): Opened[] {
    const opened: Opened[] = [];
    for (const id of GNOME_SCHEMAS) {
        const settings = openSchema(id);
        if (settings !== null) opened.push({ name: id, settings });
    }
    return opened;
}

/**
 * One binding per key of a GNOME schema. With `labels`, each binding carries its key's
 * summary for the preferences window.
 */
export function schemaBindings({ name, settings }: Opened, labels: boolean): Binding[] {
    const schema = settings.settings_schema;
    const found: Binding[] = [];
    for (const key of schema.list_keys()) {
        if (name === MEDIA_KEYS && key === CUSTOM_LIST_KEY) continue;
        const binding = {
            source: `${name} ${key}`,
            accelerators: accelerators(settings.get_value(key)),
        };
        const summary = labels ? schema.get_key(key).get_summary() : null;
        found.push(summary === null || summary === '' ? binding : { ...binding, label: summary });
    }
    return found;
}

/** Opens the custom shortcuts that the media-keys key `custom-keybindings` lists. */
export function openCustomShortcuts(mediaKeys: Gio.Settings): Opened[] {
    const opened: Opened[] = [];
    for (const path of mediaKeys.get_strv(CUSTOM_LIST_KEY)) {
        const settings = openSchema(CUSTOM_SCHEMA, path);
        if (settings === null) continue;
        const name =
            path
                .split('/')
                .filter((part) => part !== '')
                .pop() ?? path;
        opened.push({ name, settings });
    }
    return opened;
}

/**
 * The binding of a custom shortcut, named by its path. With `labels`, it carries the name
 * the user gave the shortcut, which only the preferences window shows.
 */
export function customBinding({ name, settings }: Opened, labels: boolean): Binding {
    const binding = {
        source: `custom shortcut ${name}`,
        accelerators: [settings.get_string('binding')],
    };
    const label = labels ? settings.get_string('name') : '';
    return label === '' ? binding : { ...binding, label };
}

/** Opens the portal shortcut settings of each app in the `applications` key. */
export function openPortalApps(list: Gio.Settings): Opened[] {
    const opened: Opened[] = [];
    for (const appId of new Set(list.get_strv('applications'))) {
        const path = portalAppPath(appId);
        const settings = path === null ? null : openSchema(PORTAL_APP_SCHEMA, path);
        if (settings !== null) opened.push({ name: appId, settings });
    }
    return opened;
}

/**
 * One binding per portal shortcut of an app. With `labels`, each carries the app id; the
 * shortcut's description is app-written text and stays out (docs/architecture.md section 5.4).
 */
export function portalAppBindings({ name, settings }: Opened, labels: boolean): Binding[] {
    const shortcuts: unknown = settings.get_value('shortcuts').recursiveUnpack();
    const found = portalBindings(name, shortcuts);
    return labels ? found.map((binding) => ({ ...binding, label: name })) : found;
}

// NOTE: getSettings() in js/extensions/sharedInternals.js (GNOME Shell tag 51.2) reads a
// user extension's schemas/ folder and falls back to the default source for a system one.
/** Opens another extension's settings schema as `getSettings()` does, or returns null. */
export function openExtensionSettings(dir: Gio.File, id: string): Gio.Settings | null {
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
 * One binding for another extension, holding the values of all its `as` and `s` keys. With
 * a `label`, the preferences window shows the extension's name.
 */
export function extensionBinding(uuid: string, settings: Gio.Settings, label?: string): Binding {
    const binding = {
        source: extensionSource(uuid),
        accelerators: settings.settings_schema
            .list_keys()
            .flatMap((key) => accelerators(settings.get_value(key))),
    };
    return label === undefined ? binding : { ...binding, label };
}
