import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import St from 'gi://St';

import { dbusCall, dbusErrorName } from '../dbus.js';
import { logLine, warn } from '../lib/log.js';
import {
    chooseProviders,
    type ProviderFile,
    parseProviderFile,
    uniqueByObjectPath,
} from '../lib/providers.js';
import type { ProviderGroup } from '../result.js';

// The D-Bus client of the search providers that the provider groups and the answer row share
// (docs/architecture.md sections 6.3 and 10.6).

const INTERFACE = 'org.gnome.Shell.SearchProvider2';
export const SETTINGS_SCHEMA = 'org.gnome.desktop.search-providers';

export interface Provider extends ProviderFile {
    readonly name: string;
    readonly icon: Gio.Icon | null;
    readonly group: ProviderGroup;
}

interface ProviderRequest {
    readonly method: string;
    readonly parameters: GLib.Variant;
    readonly replyType: string;
}

// TODO(#26): @girs types DesktopAppInfo.new as non-null, but it returns NULL for an
// unknown desktop id (gio/gdesktopappinfo.c, GLib 2.90.2).
function lookupDesktopApp(desktopId: string): GioUnix.DesktopAppInfo | null {
    return GioUnix.DesktopAppInfo.new(desktopId);
}

function readDirectory(path: string): string[] {
    const names: string[] = [];
    let enumerator: Gio.FileEnumerator;
    try {
        enumerator = Gio.File.new_for_path(path).enumerate_children(
            'standard::name',
            Gio.FileQueryInfoFlags.NONE,
            null,
        );
    } catch {
        return names;
    }
    try {
        for (
            let info = enumerator.next_file(null);
            info !== null;
            info = enumerator.next_file(null)
        )
            names.push(info.get_name());
    } finally {
        enumerator.close(null);
    }
    return names.sort().map((name) => GLib.build_filenamev([path, name]));
}

function readProviderFile(path: string): ProviderFile | null {
    let text: string;
    try {
        const [, bytes] = GLib.file_get_contents(path);
        text = new TextDecoder().decode(bytes);
    } catch {
        text = '';
    }
    const result = parseProviderFile(text);
    switch (result.kind) {
        case 'provider':
            return result.provider;
        case 'skipped':
            if (result.reason !== 'not a search provider')
                console.debug(logLine(`skipped search provider ${path}: ${result.reason}`));
            return null;
    }
}

// NOTE: loadRemoteSearchProviders in js/ui/remoteSearch.js and collectFromDatadirs in
// js/misc/fileUtils.js (tag 51.2): system data directories only, and a provider whose
// desktop file is missing or hidden is skipped. File names are sorted: our own design.
export function discoverProviders(settings: Gio.Settings): Provider[] {
    const found: Provider[] = [];
    for (const dir of GLib.get_system_data_dirs()) {
        for (const path of readDirectory(
            GLib.build_filenamev([dir, 'gnome-shell', 'search-providers']),
        )) {
            const file = readProviderFile(path);
            if (file === null) continue;
            const app = lookupDesktopApp(file.desktopId);
            if (!app?.should_show()) continue;
            // NOTE: ProviderInfo in js/ui/search.js (tag 51.2) labels a provider's results
            // with appInfo.get_name(); Kompas shows the same name as the group header.
            const name = app.get_name();
            const icon = app.get_icon();
            found.push({ ...file, name, icon, group: { id: file.desktopId, name, gicon: icon } });
        }
    }
    return chooseProviders(
        uniqueByObjectPath(found),
        {
            disableExternal: settings.get_boolean('disable-external'),
            disabled: settings.get_strv('disabled'),
            enabled: settings.get_strv('enabled'),
            sortOrder: settings.get_strv('sort-order'),
        },
        GLib.utf8_collate,
    );
}

export function isCancelled(error: unknown): boolean {
    return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

// NOTE: an AutoStart=false provider that is not running has no owner, and the bus answers
// NameHasNoOwner or ServiceUnknown (dbus-specification, "Message Bus Messages").
export function isNotRunning(provider: Provider, error: unknown): boolean {
    return (
        !provider.autoStart &&
        error instanceof GLib.Error &&
        (error.matches(Gio.DBusError, Gio.DBusError.NAME_HAS_NO_OWNER) ||
            error.matches(Gio.DBusError, Gio.DBusError.SERVICE_UNKNOWN))
    );
}

// NOTE: docs/architecture.md section 6.3: each call goes through the shell's session
// connection, so Kompas holds no proxy. NO_AUTO_START matches the DO_NOT_AUTO_START proxy
// flag that js/ui/remoteSearch.js (tag 51.2) sets for AutoStart=false.
export function callProvider(
    provider: Provider,
    request: ProviderRequest,
    cancellable: Gio.Cancellable,
): Promise<GLib.Variant> {
    return dbusCall({
        name: provider.busName,
        path: provider.objectPath,
        interfaceName: INTERFACE,
        ...request,
        flags: provider.autoStart ? Gio.DBusCallFlags.NONE : Gio.DBusCallFlags.NO_AUTO_START,
        cancellable,
    });
}

// NOTE: SearchResult.activate in js/ui/search.js (tag 51.2) calls ActivateResult with the
// event time. A failure is logged by its D-Bus error name.
export function activateResult(
    provider: Provider,
    result: { readonly id: string; readonly terms: readonly string[] },
    cancellable: Gio.Cancellable,
): void {
    const parameters = new GLib.Variant('(sasu)', [
        result.id,
        [...result.terms],
        global.get_current_time(),
    ]);
    const request = { method: 'ActivateResult', parameters, replyType: '()' };
    callProvider(provider, request, cancellable).catch((thrown: unknown) => {
        if (isCancelled(thrown)) return;
        warn(
            `search provider ${provider.desktopId}: ActivateResult failed: ${dbusErrorName(thrown)}`,
        );
    });
}

export function setClipboard(text: string): void {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
}
