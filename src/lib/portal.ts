import type { Binding } from './accelerator.js';

// NOTE: GLOBAL_SHORTCUTS_PATH in panels/keyboard/cc-keyboard-manager.c (gnome-control-center
// tag 51.2.1) is the parent of each app's relocatable settings.
const ROOT = '/org/gnome/settings-daemon/global-shortcuts/';

/**
 * Returns the settings path of an app's portal shortcuts, or null when the app id gives a
 * path that GSettings refuses.
 */
export function portalAppPath(appId: string): string | null {
    const path = `${ROOT}${appId}/`;
    // NOTE: path_is_valid in gio/gsettings.c (GLib tag 2.90.2) refuses a path with `//`, and
    // the app id is written by the app, so Kompas checks it before it opens the settings.
    return appId === '' || path.includes('//') ? null : path;
}

/** Names an app's portal shortcut as the holder of a binding in the clash log. */
export function portalSource(appId: string, shortcutId: string): string {
    return `app ${appId} shortcut ${shortcutId}`;
}

function isArray(value: unknown): value is readonly unknown[] {
    return Array.isArray(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Returns one binding per shortcut of an app, from the recursively unpacked `a(sa{sv})` value
 * of its `shortcuts` key. An entry or accelerator of any other shape is skipped.
 */
export function portalBindings(appId: string, shortcuts: unknown): Binding[] {
    if (!isArray(shortcuts)) return [];
    const found: Binding[] = [];
    for (const entry of shortcuts) {
        if (!isArray(entry)) continue;
        const [shortcutId, properties] = entry;
        if (typeof shortcutId !== 'string' || !isRecord(properties)) continue;
        // NOTE: cc_keyboard_item_store_to_global_shortcuts_variant in cc-keyboard-item.c
        // (gnome-control-center 51.2.1) writes the accelerators under `shortcuts` as `as`.
        const accelerators: unknown = properties['shortcuts'];
        if (!isArray(accelerators)) continue;
        found.push({
            source: portalSource(appId, shortcutId),
            accelerators: accelerators.filter(
                (accelerator): accelerator is string => typeof accelerator === 'string',
            ),
        });
    }
    return found;
}
