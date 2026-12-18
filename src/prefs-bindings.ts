import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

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
    schemaBindings,
} from './shortcut-sources.js';

const SHELL_NAME = 'org.gnome.Shell';
const SHELL_PATH = '/org/gnome/Shell';
const EXTENSIONS_INTERFACE = 'org.gnome.Shell.Extensions';
const CALL_TIMEOUT_MS = 5000;

function gnomeBindings(): Binding[] {
    const schemas = openGnomeSchemas();
    const mediaKeys = schemas.find((opened) => opened.name === MEDIA_KEYS)?.settings;
    return [
        ...schemas.flatMap((opened) => schemaBindings(opened, true)),
        ...(mediaKeys === undefined ? [] : openCustomShortcuts(mediaKeys)).map((opened) =>
            customBinding(opened, true),
        ),
    ];
}

function portalBindings(): Binding[] {
    const list = openSchema(PORTAL_SCHEMA);
    return list === null
        ? []
        : openPortalApps(list).flatMap((opened) => portalAppBindings(opened, true));
}

// NOTE: ListExtensions in data/dbus-interfaces/org.gnome.Shell.Extensions.xml (GNOME Shell
// tag 51.2); the extensions app calls it on org.gnome.Shell at /org/gnome/Shell
// (js/extensionsService.js in org.gnome.Shell.Extensions.src.gresource, tag 51.2).
function listExtensions(cancellable: Gio.Cancellable): Promise<unknown> {
    const connection = Gio.DBus.session;
    return new Promise((resolve, reject) => {
        connection.call(
            SHELL_NAME,
            SHELL_PATH,
            EXTENSIONS_INTERFACE,
            'ListExtensions',
            null,
            new GLib.VariantType('(a{sa{sv}})'),
            Gio.DBusCallFlags.NO_AUTO_START,
            CALL_TIMEOUT_MS,
            cancellable,
            (_source, result) => {
                try {
                    // The reply type above makes the reply a tuple of one dictionary.
                    const reply: unknown = connection.call_finish(result).recursiveUnpack();
                    resolve(Array.isArray(reply) ? reply[0] : undefined);
                } catch (error: unknown) {
                    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a GLib.Error is no JS Error in GJS
                    reject(error);
                }
            },
        );
    });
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
        if (settings !== null) found.push(extensionBinding(uuid, settings, entry.name));
    }
    return found;
}

/**
 * The bindings of section 9.2 as the preferences window reads them: GSettings and the
 * shell's D-Bus only, each read fresh, each binding with a label to show.
 */
export function prefsBindingSets(ownUuid: string, cancellable: Gio.Cancellable): BindingSets {
    return {
        gnome: gnomeBindings,
        extensions: () => extensionBindings(ownUuid, cancellable),
        portal: portalBindings,
    };
}
