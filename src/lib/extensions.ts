// NOTE: ExtensionState.ACTIVE is 1 in js/misc/extensionUtils.js (GNOME Shell tag 51.2).
// @girs/gnome-shell 51.0.1 calls the member ENABLED, which is undefined at run time.
const ACTIVE = 1;

/** What Kompas reads of an entry of `Main.extensionManager.lookup(uuid)`. */
export interface ExtensionEntry {
    readonly uuid: string;
    readonly state: number | undefined;
    /** `metadata['settings-schema']`, untyped because `metadata.json` is the extension's own file. */
    readonly settingsSchema: unknown;
}

export interface SchemaToScan {
    readonly uuid: string;
    readonly schema: string;
}

/**
 * Returns the settings schema of each active extension other than `ownUuid`, the extensions
 * whose keys can hold a keystroke (docs/architecture.md section 9.2).
 */
export function schemasToScan(ownUuid: string, entries: readonly ExtensionEntry[]): SchemaToScan[] {
    const found: SchemaToScan[] = [];
    for (const { uuid, state, settingsSchema } of entries) {
        if (uuid === ownUuid || state !== ACTIVE) continue;
        if (typeof settingsSchema !== 'string' || settingsSchema === '') continue;
        found.push({ uuid, schema: settingsSchema });
    }
    return found;
}

/** Names an extension as the holder of a binding in the clash log. */
export function extensionSource(uuid: string): string {
    return `extension ${uuid}`;
}

/** An entry of the `ListExtensions()` reply, with what the preferences window reads. */
export interface ListedExtension extends ExtensionEntry {
    /** The extension's folder, or null when the entry names none. */
    readonly path: string | null;
    /** The `name` of its `metadata.json`, or the uuid when the entry has no name. */
    readonly name: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// NOTE: ListExtensions in data/dbus-interfaces/org.gnome.Shell.Extensions.xml (GNOME Shell
// tag 51.2) maps each uuid to an a{sv} with `state` as `d`, `path`, `name` and the keys of
// metadata.json; serializeExtension in js/misc/extensionUtils.js packs every number as `d`.
/**
 * Reads the recursively unpacked `a{sa{sv}}` reply of `ListExtensions()`. An entry of any
 * other shape is skipped.
 */
export function listedExtensions(reply: unknown): ListedExtension[] {
    if (!isRecord(reply)) return [];
    const found: ListedExtension[] = [];
    for (const [uuid, info] of Object.entries(reply)) {
        if (!isRecord(info)) continue;
        const { state, path, name } = info;
        found.push({
            uuid,
            state: typeof state === 'number' ? state : undefined,
            settingsSchema: info['settings-schema'],
            path: typeof path === 'string' && path !== '' ? path : null,
            name: typeof name === 'string' && name !== '' ? name : uuid,
        });
    }
    return found;
}
