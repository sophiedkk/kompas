import { FILES_DESKTOP_ID } from './actions.js';
import { parseKeyFile, readBoolean, readString } from './keyfile.js';

/** A search provider as its `.ini` file declares it (docs/architecture.md section 6.3). */
export interface ProviderFile {
    readonly desktopId: string;
    readonly busName: string;
    readonly objectPath: string;
    readonly autoStart: boolean;
    readonly defaultEnabled: boolean;
}

/** Why a file gives no provider. Each reason is safe to log: it names no user data. */
export type SkipReason =
    | 'unreadable'
    | 'not a search provider'
    | 'missing DesktopId'
    | 'missing BusName'
    | 'missing ObjectPath'
    | 'not the BusName of Files'
    | 'version 1';

export type ProviderFileResult =
    | { readonly kind: 'provider'; readonly provider: ProviderFile }
    | { readonly kind: 'skipped'; readonly reason: SkipReason };

const GROUP = 'Shell Search Provider';
// NOTE: docs/architecture.md section 6.3: the BusName in
// data/org.gnome.Nautilus.search-provider.ini.in (Nautilus 51.2).
const FILES_BUS_NAME = 'org.gnome.Nautilus';

function skipped(reason: SkipReason): ProviderFileResult {
    return { kind: 'skipped', reason };
}

// NOTE: loadRemoteSearchProviders in js/ui/remoteSearch.js (tag 51.2) reads these keys,
// with Version 1 and AutoStart true by default, and compares `version >= 2` as a number.
/** Reads one search provider `.ini` file. Kompas uses version 2 providers only. */
// eslint-disable-next-line complexity -- a short pure parser of provider files, each key covered in providers.test.ts
export function parseProviderFile(text: string): ProviderFileResult {
    const file = parseKeyFile(text);
    if (file === null) return skipped('unreadable');
    if (!file.has(GROUP)) return skipped('not a search provider');
    const desktopId = readString(file, GROUP, 'DesktopId');
    if (desktopId === null || desktopId === '') return skipped('missing DesktopId');
    const busName = readString(file, GROUP, 'BusName');
    if (busName === null || busName === '') return skipped('missing BusName');
    if (desktopId === FILES_DESKTOP_ID && busName !== FILES_BUS_NAME)
        return skipped('not the BusName of Files');
    const objectPath = readString(file, GROUP, 'ObjectPath');
    if (objectPath === null || objectPath === '') return skipped('missing ObjectPath');
    const version = Number(readString(file, GROUP, 'Version') ?? '1');
    if (!(version >= 2)) return skipped('version 1');
    return {
        kind: 'provider',
        provider: {
            desktopId,
            busName,
            objectPath,
            autoStart: readBoolean(file, GROUP, 'AutoStart') ?? true,
            defaultEnabled: !(readBoolean(file, GROUP, 'DefaultDisabled') ?? false),
        },
    };
}

/** Keeps the first provider for each object path, so the first data directory wins. */
export function uniqueByObjectPath<P extends { readonly objectPath: string }>(
    providers: readonly P[],
): P[] {
    const seen = new Set<string>();
    return providers.filter((provider) => {
        if (seen.has(provider.objectPath)) return false;
        seen.add(provider.objectPath);
        return true;
    });
}

/** The keys of the `org.gnome.desktop.search-providers` schema that Kompas reads. */
export interface ProviderSettings {
    readonly disableExternal: boolean;
    readonly disabled: readonly string[];
    readonly enabled: readonly string[];
    readonly sortOrder: readonly string[];
}

// NOTE: loadRemoteSearchProviders in js/ui/remoteSearch.js (tag 51.2) applies these rules,
// and sorts providers missing from sort-order by app name with GLib.utf8_collate.
/** The providers to query, in the order their groups show (docs/architecture.md section 6.3). */
export function chooseProviders<
    P extends {
        readonly desktopId: string;
        readonly defaultEnabled: boolean;
        readonly name: string;
    },
>(
    providers: readonly P[],
    settings: ProviderSettings,
    collate: (a: string, b: string) => number,
): P[] {
    if (settings.disableExternal) return [];
    const on = providers.filter((provider) =>
        provider.defaultEnabled
            ? !settings.disabled.includes(provider.desktopId)
            : settings.enabled.includes(provider.desktopId),
    );
    const rank = (provider: P): number => {
        const index = settings.sortOrder.indexOf(provider.desktopId);
        return index === -1 ? settings.sortOrder.length : index;
    };
    return on.sort((a, b) => rank(a) - rank(b) || collate(a.name, b.name));
}

// NOTE: getTermsForSearchString in js/ui/searchController.js (tag 51.2) trims the text
// and splits it at whitespace.
/** The search terms for a provider call; an empty list for blank text. */
export function searchTerms(text: string): string[] {
    const trimmed = text.trim();
    return trimmed === '' ? [] : trimmed.split(/\s+/);
}

export function sameTerms(a: readonly string[], b: readonly string[]): boolean {
    return a.join(' ') === b.join(' ');
}

// NOTE: setTerms in js/ui/search.js (tag 51.2): a search refines the previous one when its
// terms, joined with spaces, start with the previous terms joined the same way.
/** True when `terms` refine `previous`, so a provider may search only its previous results. */
export function isSubsearch(previous: readonly string[], terms: readonly string[]): boolean {
    return previous.length > 0 && terms.join(' ').startsWith(previous.join(' '));
}

const SPECIAL = 'special:';

// NOTE: filterResults in js/ui/remoteSearch.js (tag 51.2) keeps `special:` ids apart from
// the cut of regular ones; Kompas keeps them within the group's rows. Our own design.
/** The result ids a group shows: at most `limit`, `special:` ids kept before regular ones. */
export function shownIds(ids: readonly string[], limit: number): string[] {
    if (ids.length <= limit) return [...ids];
    const special = ids.filter((id) => id.startsWith(SPECIAL)).slice(0, limit);
    const regular = ids.filter((id) => !id.startsWith(SPECIAL)).slice(0, limit - special.length);
    return [...regular, ...special];
}

/**
 * What an app has beyond the results its card lists: how many, or `some` when only their
 * existence is known, as the file index returns no total.
 */
export type MoreResults = number | 'some';

// NOTE: updateSearch in js/ui/search.js (tag 51.2) counts the result set minus the ids it
// shows as `moreCount`.
export function countBeyond(found: readonly string[], asked: readonly string[]): number {
    return Math.max(found.length - asked.length, 0);
}

// NOTE: docs/architecture.md section 5.11: the file index is asked for one row more than the
// card lists, and that row says there is more. No specification governs this: our own design.
/** The hits a card lists, and whether the extra one exists. */
export function cutHits<T>(
    hits: readonly T[],
    limit: number,
): { readonly shown: readonly T[]; readonly more: MoreResults } {
    return { shown: hits.slice(0, limit), more: hits.length > limit ? 'some' : 0 };
}

/** The meta keys Kompas reads from one `GetResultMetas` entry, each null when absent. */
export interface RawMeta {
    readonly id: string | null;
    readonly name: string | null;
    readonly description: string | null;
    readonly clipboardText: string | null;
}

export interface ResultMeta {
    readonly id: string;
    readonly name: string;
    readonly description: string | null;
    readonly clipboardText: string | null;
}

/**
 * Pairs each id with its meta, in the order of `ids`. A meta without an `id` or a `name`
 * (both required by `org.gnome.ShellSearchProvider2.xml`) is dropped, and so is an id
 * whose meta did not come back. Other fields of the metas pass through.
 */
export function orderMetas<T extends RawMeta>(
    ids: readonly string[],
    metas: readonly T[],
): (T & ResultMeta)[] {
    const byId = new Map<string, T & ResultMeta>();
    for (const meta of metas) {
        if (meta.id === null || meta.id === '' || meta.name === null || meta.name === '') continue;
        if (!byId.has(meta.id)) byId.set(meta.id, { ...meta, id: meta.id, name: meta.name });
    }
    return ids.flatMap((id) => byId.get(id) ?? []);
}

/** The numbers of a provider's `icon-data` value `(iiibiiay)` and the length of its bytes. */
export interface IconData {
    readonly width: number;
    readonly height: number;
    readonly rowStride: number;
    readonly hasAlpha: boolean;
    readonly bitsPerSample: number;
    readonly length: number;
}

// NOTE: shell_util_create_pixbuf_from_data in src/shell-util.c (GNOME Shell 51.2) refuses
// these values with a critical warning, so Kompas checks them first and keeps the app icon.
export function iconDataFits(data: IconData): boolean {
    if (data.bitsPerSample !== 8 || data.width <= 0 || data.height <= 0) return false;
    const rowMin = data.width * (data.hasAlpha ? 4 : 3);
    return data.rowStride >= rowMin && data.length >= (data.height - 1) * data.rowStride + rowMin;
}
