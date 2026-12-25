import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// NOTE: the preferences host (js/dbusServices/extensions/extensionsService.js, GNOME Shell
// 51.2) gives its window this Wayland app id and no GTK application id.
const HOST_APP_ID = 'org.gnome.Shell.Extensions';

// NOTE: openPreferences() on an open window only fails ("Already showing a prefs dialog",
// extensionsService.js, 51.2), and the window's own present() has no activation token.
/**
 * Brings the preferences window titled `name`, the extension's own name, to the front, or
 * opens one with `open` (docs/architecture.md section 10.10).
 */
export function showPreferences(name: string, open: () => void): void {
    const window = global.display
        .list_all_windows()
        .find((w) => w.get_wm_class() === HOST_APP_ID && w.get_title() === name);
    if (window === undefined) open();
    else Main.activateWindow(window);
}
