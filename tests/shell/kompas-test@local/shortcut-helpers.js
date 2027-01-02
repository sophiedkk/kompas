// Shortcuts that other apps and the desktop hold, for checks (docs/architecture.md section 13.2).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const MEDIA_KEYS = 'org.gnome.settings-daemon.plugins.media-keys';

const CUSTOM_KEYS = ['name', 'command', 'binding'];

// Adds an invented custom shortcut in the throwaway settings while `body` runs, then removes it.
export async function withCustomShortcut(path, name, accelerator, body) {
    const mediaKeys = new Gio.Settings({ schema_id: MEDIA_KEYS });
    const custom = new Gio.Settings({ schema_id: `${MEDIA_KEYS}.custom-keybinding`, path });
    const list = mediaKeys.get_strv('custom-keybindings');
    try {
        custom.set_string('name', name);
        custom.set_string('command', 'true');
        custom.set_string('binding', accelerator);
        mediaKeys.set_strv('custom-keybindings', [...list, path]);
        await body();
    } finally {
        mediaKeys.set_strv('custom-keybindings', list);
        for (const key of CUSTOM_KEYS) custom.reset(key);
    }
}

const PORTAL_SCHEMA = 'org.gnome.settings-daemon.global-shortcuts';

// The `shortcuts` value of an invented portal app; `entries` are [id, accelerator] pairs.
function portalShortcuts(entries) {
    return new GLib.Variant(
        'a(sa{sv})',
        entries.map(([id, accelerator]) => [
            id,
            { description: new GLib.Variant('s', 'Invented portal description'), shortcuts: new GLib.Variant('as', [accelerator]) },
        ]),
    );
}

// Writes an invented app's portal shortcuts where gnome-control-center stores the ones the
// user approved (docs/architecture.md section 9.2) while `body` runs, then removes them.
export async function withPortalShortcuts(appId, entries, body) {
    const list = new Gio.Settings({ schema_id: PORTAL_SCHEMA });
    const app = new Gio.Settings({ schema_id: `${PORTAL_SCHEMA}.application`, path: `/org/gnome/settings-daemon/global-shortcuts/${appId}/` });
    const apps = list.get_strv('applications');
    try {
        app.set_value('shortcuts', portalShortcuts(entries));
        list.set_strv('applications', [...apps, appId]);
        await body();
    } finally {
        list.set_strv('applications', apps);
        app.reset('shortcuts');
    }
}
