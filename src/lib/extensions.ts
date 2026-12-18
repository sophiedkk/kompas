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
