import Gio from 'gi://Gio';

import { dbusCall } from './dbus.js';
import type { Binding } from './lib/accelerator.js';
import { listedExtensions, schemasToScan } from './lib/extensions.js';
import type { BindingSets } from './lib/shortcut-check.js';
import {
    customBinding,
    extensionBinding,
    MEDIA_KEYS,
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
import { releaseSettings } from './release-settings.js';

const SHELL_NAME = 'org.gnome.Shell';
const SHELL_PATH = '/org/gnome/Shell';
const EXTENSIONS_INTERFACE = 'org.gnome.Shell.Extensions';

function gnomeBindings(): Binding[] {
    const schemas = openGnomeSchemas();
    const mediaKeys = schemas.find((opened) => opened.name === MEDIA_KEYS)?.settings;
    const custom = mediaKeys === undefined ? [] : openCustomShortcuts(mediaKeys);
    const found = [
        ...schemas.flatMap((opened) => schemaBindings(opened)),
        ...custom.map((opened) => customBinding(opened)),
    ];
    releaseOpened([...schemas, ...custom]);
    return found;
}

function portalBindings(): Binding[] {
    const list = openSchema(PORTAL_SCHEMA);
    if (list === null) return [];
    const apps = openPortalApps(list);
    const found = apps.flatMap((opened) => portalAppBindings(opened));
    releaseOpened(apps);
    releaseSettings(list);
    return found;
}

// NOTE: ListExtensions in data/dbus-interfaces/org.gnome.Shell.Extensions.xml (GNOME Shell
// tag 51.2); the extensions app calls it on org.gnome.Shell at /org/gnome/Shell
// (js/extensionsService.js in org.gnome.Shell.Extensions.src.gresource, tag 51.2).
async function listExtensions(cancellable: Gio.Cancellable): Promise<unknown> {
    const reply = await dbusCall({
        name: SHELL_NAME,
        path: SHELL_PATH,
        interfaceName: EXTENSIONS_INTERFACE,
        method: 'ListExtensions',
        parameters: null,
        replyType: '(a{sa{sv}})',
        flags: Gio.DBusCallFlags.NO_AUTO_START,
        cancellable,
    });
    // The reply type above makes the reply a tuple of one dictionary.
    const unpacked: unknown = reply.recursiveUnpack();
    return Array.isArray(unpacked) ? unpacked[0] : undefined;
}

async function extensionBindings(
    ownUuid: string,
    cancellable: Gio.Cancellable,
): Promise<Binding[]> {
    const listed = listedExtensions(await listExtensions(cancellable));
    const found: Binding[] = [];
    for (const { uuid, schema } of schemasToScan(ownUuid, listed)) {
        const entry = listed.find((extension) => extension.uuid === uuid);
        const path = entry?.path ?? null;
        if (entry === undefined || path === null) continue;
        let settings: Gio.Settings | null = null;
        try {
            settings = openExtensionSettings(Gio.File.new_for_path(path), schema);
        } catch {
            // An extension whose schema cannot be read holds no binding Kompas can compare.
        }
        if (settings === null) continue;
        found.push(extensionBinding(uuid, settings, entry.name));
        releaseSettings(settings);
    }
    return found;
}

/**
 * The bindings of section 9.2, which the preferences window and the first run compare with:
 * GSettings and the shell's D-Bus only, each read fresh, each binding with a label to show.
 */
export function bindingSets(ownUuid: string, cancellable: Gio.Cancellable): BindingSets {
    return {
        gnome: gnomeBindings,
        extensions: () => extensionBindings(ownUuid, cancellable),
        portal: portalBindings,
    };
}
