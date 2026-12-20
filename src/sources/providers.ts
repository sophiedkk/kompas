/* eslint-disable max-lines -- TODO(#102): the D-Bus helper moves to src/dbus.ts and #toItem splits */
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import { type ActionId, actionsFor } from '../lib/actions.js';
import { loggableId } from '../lib/contain.js';
import { logLine } from '../lib/log.js';
import type { ResultGroup } from '../lib/selection.js';
import { matchRanges } from '../lib/match.js';
import {
    chooseProviders,
    iconDataFits,
    isSubsearch,
    orderMetas,
    type ProviderFile,
    parseProviderFile,
    type RawMeta,
    type ResultMeta,
    sameTerms,
    searchTerms,
    shownIds,
    uniqueByObjectPath,
} from '../lib/providers.js';
import type { ProviderOutcome, ProviderProgress } from '../lib/search-status.js';
import type { ActionContext, ResultItem } from '../popup.js';

const INTERFACE = 'org.gnome.Shell.SearchProvider2';
const SETTINGS_SCHEMA = 'org.gnome.desktop.search-providers';
// NOTE: MAX_LIST_SEARCH_RESULTS_ROWS in js/ui/search.js (tag 51.2): the overview shows
// 5 rows per list provider, and Kompas gives each provider group as many.
const GROUP_ROWS = 5;
// NOTE: docs/architecture.md section 6.3: js/ui/search.js (tag 51.2) waits 150 ms before
// it calls providers; Kompas restarts the wait on each keystroke. Our own design.
const DELAY_MS = 150;
// NOTE: docs/architecture.md section 6.3: the shell waits the GDBus default of about 25 s
// (g-default-timeout); Kompas gives up after 5 s. Our own design.
const CALL_TIMEOUT_MS = 5000;

interface Provider extends ProviderFile {
    readonly name: string;
    readonly icon: Gio.Icon | null;
    readonly group: ResultGroup;
}

interface Answer {
    readonly terms: readonly string[];
    readonly ids: readonly string[];
}

/** The provider groups known for the current terms, and how far the providers are. */
export interface ProviderResults {
    readonly groups: readonly ResultItem[];
    readonly progress: ProviderProgress;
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
function discover(settings: Gio.Settings): Provider[] {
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
            found.push({
                ...file,
                name,
                icon: app.get_icon(),
                group: { id: file.desktopId, name },
            });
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

function isCancelled(error: unknown): boolean {
    return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

// The D-Bus error name, or the GLib domain and code: never the message, which a provider
// may build from the typed terms (docs/architecture.md section 4.6).
function describeError(error: unknown): string {
    if (!(error instanceof GLib.Error)) return 'unknown error';
    return (
        Gio.DBusError.get_remote_error(error) ??
        `${GLib.quark_to_string(error.domain)} ${String(error.code)}`
    );
}

// NOTE: an AutoStart=false provider that is not running has no owner, and the bus answers
// NameHasNoOwner or ServiceUnknown (dbus-specification, "Message Bus Messages").
function isNotRunning(provider: Provider, error: unknown): boolean {
    return (
        !provider.autoStart &&
        error instanceof GLib.Error &&
        (error.matches(Gio.DBusError, Gio.DBusError.NAME_HAS_NO_OWNER) ||
            error.matches(Gio.DBusError, Gio.DBusError.SERVICE_UNKNOWN))
    );
}

/** A D-Bus method call on the shell's session connection, as a promise. */
// eslint-disable-next-line max-params -- TODO(#102): one D-Bus helper with an options object replaces it
function dbusCall(
    busName: string,
    objectPath: string,
    interfaceName: string,
    method: string,
    parameters: GLib.Variant,
    replyType: string,
    flags: Gio.DBusCallFlags,
    cancellable: Gio.Cancellable,
): Promise<GLib.Variant> {
    const connection = Gio.DBus.session;
    return new Promise((resolve, reject) => {
        connection.call(
            busName,
            objectPath,
            interfaceName,
            method,
            parameters,
            new GLib.VariantType(replyType),
            flags,
            CALL_TIMEOUT_MS,
            cancellable,
            (_source, result) => {
                try {
                    resolve(connection.call_finish(result));
                } catch (error: unknown) {
                    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a GLib.Error is no JS Error in GJS, and callers match on it
                    reject(
                        error instanceof GLib.Error || error instanceof Error
                            ? error
                            : new Error(String(error)),
                    );
                }
            },
        );
    });
}

// NOTE: docs/architecture.md section 6.3: each call goes through the shell's session
// connection, so Kompas holds no proxy. NO_AUTO_START matches the DO_NOT_AUTO_START proxy
// flag that js/ui/remoteSearch.js (tag 51.2) sets for AutoStart=false.
// eslint-disable-next-line max-params -- TODO(#102): one D-Bus helper with an options object replaces it
function call(
    provider: Provider,
    method: string,
    parameters: GLib.Variant,
    replyType: string,
    cancellable: Gio.Cancellable,
): Promise<GLib.Variant> {
    return dbusCall(
        provider.busName,
        provider.objectPath,
        INTERFACE,
        method,
        parameters,
        replyType,
        provider.autoStart ? Gio.DBusCallFlags.NONE : Gio.DBusCallFlags.NO_AUTO_START,
        cancellable,
    );
}

// NOTE: docs/architecture.md section 7.1: ShowItems(uris, startup id) of
// org.freedesktop.FileManager1 opens each URI's folder with the item selected
// (data/freedesktop-dbus-interfaces.xml, Nautilus tag 51.2).
function showItems(uri: string, cancellable: Gio.Cancellable): Promise<GLib.Variant> {
    return dbusCall(
        'org.freedesktop.FileManager1',
        '/org/freedesktop/FileManager1',
        'org.freedesktop.FileManager1',
        'ShowItems',
        new GLib.Variant('(ass)', [[uri], '']),
        '()',
        Gio.DBusCallFlags.NONE,
        cancellable,
    );
}

function setClipboard(text: string): void {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
}

// NOTE: docs/architecture.md section 7.1: a Files result offers Copy Path only when its URI
// has a local path; get_path() returns null for trash:/// and most remote URIs.
function localPath(uri: string): string | null {
    return Gio.File.new_for_uri(uri).get_path();
}

function readIds(reply: GLib.Variant): string[] {
    return reply.get_child_value(0).get_strv();
}

// TODO(#26): @girs types lookup_value as non-null, but it returns NULL for a missing key
// or a value of another type (glib/gvariant.c, GLib 2.90.2).
function lookupValue(dict: GLib.Variant, key: string, type: string | null): GLib.Variant | null {
    return dict.lookup_value(key, type === null ? null : new GLib.VariantType(type));
}

function stringKey(meta: GLib.Variant, key: string): string | null {
    const value = lookupValue(meta, key, 's');
    return value === null ? null : value.get_string()[0];
}

function readMetas(reply: GLib.Variant): RawMeta[] {
    const list = reply.get_child_value(0);
    const metas: RawMeta[] = [];
    for (let i = 0; i < list.n_children(); i++) {
        const meta = list.get_child_value(i);
        metas.push({
            id: stringKey(meta, 'id'),
            name: stringKey(meta, 'name'),
            description: stringKey(meta, 'description'),
            clipboardText: stringKey(meta, 'clipboardText'),
        });
    }
    return metas;
}

function iconFromString(name: string): Gio.Icon | null {
    try {
        return Gio.icon_new_for_string(name);
    } catch {
        return null;
    }
}

// Characters sends its glyph only this way (searchProvider.js, gnome-characters tag 51.0).
function iconFromData(value: GLib.Variant): Gio.Icon | null {
    const int = (index: number): number => value.get_child_value(index).get_int32();
    const bytes = value.get_child_value(6).get_data_as_bytes().toArray();
    const data = {
        width: int(0),
        height: int(1),
        rowStride: int(2),
        hasAlpha: value.get_child_value(3).get_boolean(),
        bitsPerSample: int(4),
        length: bytes.length,
    };
    if (!iconDataFits(data)) return null;
    const { width, height, rowStride, hasAlpha, bitsPerSample } = data;
    const rgb = GdkPixbuf.Colorspace.RGB;
    return Shell.util_create_pixbuf_from_data(
        bytes,
        rgb,
        hasAlpha,
        bitsPerSample,
        width,
        height,
        rowStride,
    );
}

// NOTE: createIcon in js/ui/remoteSearch.js (tag 51.2) reads `icon` (a serialized GIcon),
// then `gicon` (a GIcon string), then the deprecated `icon-data` (raw pixels). Without any
// of them, or with a malformed one, the row shows the provider's app icon.
function iconFromMeta(meta: GLib.Variant): Gio.Icon | null {
    const icon = lookupValue(meta, 'icon', null);
    if (icon !== null) return Gio.icon_deserialize(icon);
    const name = stringKey(meta, 'gicon');
    if (name !== null) return iconFromString(name);
    const data = lookupValue(meta, 'icon-data', '(iiibiiay)');
    return data === null ? null : iconFromData(data);
}

function metaIcon(reply: GLib.Variant, id: string): Gio.Icon | null {
    const list = reply.get_child_value(0);
    for (let i = 0; i < list.n_children(); i++) {
        const meta = list.get_child_value(i);
        if (stringKey(meta, 'id') === id) return iconFromMeta(meta);
    }
    return null;
}

/**
 * Results from GNOME search providers over D-Bus (docs/architecture.md section 6.3), one
 * group per provider. Results arrive after `search()` returns, through its listener.
 */
export class ProviderSource {
    #settings: Gio.Settings | null = new Gio.Settings({ schema_id: SETTINGS_SCHEMA });
    #lifetime = new Gio.Cancellable();
    #query: Gio.Cancellable | null = null;
    #delay = 0;
    #providers: Provider[] | null = null;
    #terms: readonly string[] = [];
    #groups = new Map<Provider, ResultItem[]>();
    #outcomes = new Map<Provider, ProviderOutcome>();
    #answers = new Map<Provider, Answer>();
    #listener: ((results: ProviderResults) => void) | null = null;

    /**
     * Returns the provider results known now for `text`. When the terms changed, that is
     * none: providers are asked after a delay, and `listener` gets every group so far each
     * time a provider answers or fails. Results for older terms never reach it.
     */
    search(text: string, listener: (results: ProviderResults) => void): ProviderResults {
        this.#listener = listener;
        const terms = searchTerms(text);
        if (sameTerms(terms, this.#terms)) return this.#results();
        this.#cancel();
        this.#terms = terms;
        this.#groups.clear();
        this.#outcomes.clear();
        if (terms.length > 0)
            this.#delay = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DELAY_MS, () => {
                this.#delay = 0;
                try {
                    this.#start();
                } catch (error: unknown) {
                    console.error(logLine(`search provider query failed: ${describeError(error)}`));
                }
                // NOTE: docs/architecture.md section 8.1: with no provider to ask, or none
                // left after a failed start, the query is settled now.
                if (this.#outcomes.size === 0) this.#listener?.(this.#results());
                return GLib.SOURCE_REMOVE;
            });
        return this.#results();
    }

    /** Drops the current query and its results; the next search discovers providers anew. */
    stop(): void {
        this.#cancel();
        this.#listener = null;
        this.#terms = [];
        this.#groups.clear();
        this.#outcomes.clear();
        this.#answers.clear();
        this.#providers = null;
    }

    destroy(): void {
        this.stop();
        this.#lifetime.cancel();
        this.#settings = null;
    }

    #cancel(): void {
        if (this.#delay !== 0) GLib.source_remove(this.#delay);
        this.#delay = 0;
        this.#query?.cancel();
        this.#query = null;
    }

    #start(): void {
        if (this.#settings === null) return;
        this.#providers ??= discover(this.#settings);
        const cancellable = new Gio.Cancellable();
        this.#query = cancellable;
        for (const provider of this.#providers) this.#outcomes.set(provider, 'pending');
        for (const provider of this.#providers)
            this.#ask(provider, this.#terms, cancellable)
                .then((outcome) => {
                    this.#settle(provider, outcome, cancellable);
                })
                .catch((error: unknown) => {
                    console.error(
                        logLine(`search provider ${provider.desktopId}: ${describeError(error)}`),
                    );
                });
    }

    // A provider settles once per query; an answer for older terms changes nothing.
    #settle(provider: Provider, outcome: ProviderOutcome, cancellable: Gio.Cancellable): void {
        if (cancellable.is_cancelled()) return;
        this.#outcomes.set(provider, outcome);
        this.#listener?.(this.#results());
    }

    // NOTE: _doProviderSearch in js/ui/search.js (tag 51.2) ends a provider's search in a
    // `finally`, so a provider that fails counts as done, as one that times out does here.
    async #ask(
        provider: Provider,
        terms: readonly string[],
        cancellable: Gio.Cancellable,
    ): Promise<ProviderOutcome> {
        const previous = this.#answers.get(provider);
        const subsearch = previous !== undefined && isSubsearch(previous.terms, terms);
        const method = subsearch ? 'GetSubsearchResultSet' : 'GetInitialResultSet';
        try {
            const reply = await call(
                provider,
                method,
                subsearch
                    ? new GLib.Variant('(asas)', [[...previous.ids], [...terms]])
                    : new GLib.Variant('(as)', [[...terms]]),
                '(as)',
                cancellable,
            );
            if (cancellable.is_cancelled()) return 'failed';
            const ids = readIds(reply);
            this.#answers.set(provider, { terms, ids });
            const shown = shownIds(ids, GROUP_ROWS);
            if (shown.length === 0) return 'answered';
            const metas = await call(
                provider,
                'GetResultMetas',
                new GLib.Variant('(as)', [shown]),
                '(aa{sv})',
                cancellable,
            );
            if (cancellable.is_cancelled()) return 'failed';
            const items = orderMetas(shown, readMetas(metas)).map((meta) =>
                this.#toItem(provider, meta, metaIcon(metas, meta.id) ?? provider.icon, terms),
            );
            this.#groups.set(provider, items);
            return 'answered';
        } catch (error: unknown) {
            if (cancellable.is_cancelled() || isCancelled(error) || isNotRunning(provider, error))
                return 'failed';
            console.warn(
                logLine(
                    `search provider ${provider.desktopId}: ${method} failed: ${describeError(error)}`,
                ),
            );
            return 'failed';
        }
    }

    #results(): ProviderResults {
        return {
            groups: (this.#providers ?? []).flatMap((provider) => this.#groups.get(provider) ?? []),
            progress: { starting: this.#delay !== 0, outcomes: [...this.#outcomes.values()] },
        };
    }

    // eslint-disable-next-line max-lines-per-function -- TODO(#102): the item builder splits into choosing and running an action
    #toItem(
        provider: Provider,
        meta: ResultMeta,
        gicon: Gio.Icon | null,
        terms: readonly string[],
    ): ResultItem {
        const lifetime = this.#lifetime;
        // NOTE: provider ids are free-form, so the prefix keeps them apart from app and
        // window ids. No specification governs this: our own design.
        const id = `provider:${provider.desktopId}:${meta.id}`;
        // NOTE: SearchResult.activate in js/ui/search.js (tag 51.2) copies clipboardText only
        // when it is set and not empty.
        const clipboardText =
            meta.clipboardText !== null && meta.clipboardText !== '' ? meta.clipboardText : null;
        const scheme = GLib.Uri.peek_scheme(meta.id);
        const actions = actionsFor({
            kind: 'provider',
            desktopId: provider.desktopId,
            scheme,
            hasPath: scheme !== null && localPath(meta.id) !== null,
            hasClipboardText: clipboardText !== null,
        });
        // NOTE: SearchResult.activate in js/ui/search.js (tag 51.2) calls ActivateResult
        // with the event time, then copies clipboardText (docs/architecture.md section 7.3).
        const activateResult = (): void => {
            const parameters = new GLib.Variant('(sasu)', [
                meta.id,
                [...terms],
                global.get_current_time(),
            ]);
            call(provider, 'ActivateResult', parameters, '()', lifetime).catch((error: unknown) => {
                if (isCancelled(error)) return;
                console.warn(
                    logLine(
                        `search provider ${provider.desktopId}: ActivateResult failed: ${describeError(error)}`,
                    ),
                );
            });
            if (clipboardText !== null) setClipboard(clipboardText);
        };
        return {
            id,
            kind: 'provider',
            name: meta.name,
            group: provider.group,
            // NOTE: docs/architecture.md section 5.2: a provider matches names its own way, so
            // the row bolds the terms as one query. No specification governs this: our own design.
            highlights: matchRanges(meta.name, terms.join(' ')),
            description: meta.description,
            gicon,
            actions,
            activate(action: ActionId, context: ActionContext): void {
                switch (action) {
                    case 'open':
                    case 'copy':
                        activateResult();
                        return;
                    case 'paste':
                        // NOTE: docs/architecture.md section 7.2: paste back skips
                        // ActivateResult, which in Calculator and Characters only copies.
                        if (clipboardText !== null) context.pasteBack(clipboardText);
                        return;
                    case 'show-in-files':
                        showItems(meta.id, lifetime).catch((error: unknown) => {
                            if (isCancelled(error)) return;
                            console.warn(
                                logLine(
                                    `${loggableId(id)}: Show in Files failed: ${describeError(error)}; opening instead`,
                                ),
                            );
                            activateResult();
                        });
                        return;
                    case 'copy-path': {
                        const path = localPath(meta.id);
                        if (path !== null) setClipboard(path);
                        return;
                    }
                    case 'new-window':
                    case 'quit':
                    case 'switch':
                    case 'close':
                        return;
                }
            },
        };
    }
}
