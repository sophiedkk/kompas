// Invented client for the headless shell harness (docs/architecture.md section 13.2). It builds
// the Keyboard group of the installed extension (its folder is the argument) in a window of its
// own, activates the row as Ctrl+? does, twice and once more after closing, and prints what the
// group and the dialog hold and how many dialogs showed as one line of JSON.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

const [directory] = System.programArgs;
if (!directory) throw new Error('kompas-keys-client.js needs the extension folder as its argument');
const { keyboardGroup } = await import(GLib.filename_to_uri(GLib.build_filenamev([directory, 'prefs-keyboard.js']), null));

// The widgets under `widget`, `widget` included.
function walk(widget, found = []) {
    found.push(widget);
    for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) walk(child, found);
    return found;
}

// The title, subtitle and keys of each row of the dialog. libadwaita's row type is private, so a
// row is the preferences row around a shortcut label.
function keysOf(dialog) {
    const rows = walk(dialog).filter((widget) => widget instanceof Adw.PreferencesRow);
    return rows.flatMap((row) => {
        const inside = walk(row);
        const shortcuts = inside.filter((widget) => widget instanceof Adw.ShortcutLabel);
        const drawn = new Set(shortcuts.flatMap((label) => walk(label)));
        const subtitle = inside
            .filter((widget) => widget instanceof Gtk.Label && !drawn.has(widget) && widget.visible)
            .map((label) => label.label)
            .filter((text) => text !== '' && text !== row.title);
        return shortcuts.map((label) => [row.title, subtitle.join(), label.accelerator]);
    });
}

const app = new Adw.Application({ application_id: 'local.kompas.Keys', flags: Gio.ApplicationFlags.NON_UNIQUE });
app.connect('activate', () => {
    const window = new Adw.ApplicationWindow({ application: app, title: 'Kompas Keys', default_width: 600, default_height: 700 });
    const { group } = keyboardGroup(window, (text) => text);
    const page = new Adw.PreferencesPage();
    page.add(group);
    window.content = page;
    window.present();
    const row = walk(group).find((widget) => widget instanceof Adw.ActionRow);
    row.emit('activated');
    row.emit('activated');
    const open = window.get_dialogs().get_n_items();
    // Once the dialog is mapped, it has built its rows.
    const dialog = window.visible_dialog;
    const report = () => {
        const keys = keysOf(dialog);
        dialog.connect('closed', () =>
            GLib.idle_add(GLib.PRIORITY_LOW, () => {
                const left = window.get_dialogs().get_n_items();
                row.emit('activated');
                const reopened = window.get_dialogs().get_n_items() - left;
                print(JSON.stringify({ group: group.title, row: row.title, keys, open, reopened }));
                app.quit();
                return GLib.SOURCE_REMOVE;
            }),
        );
        dialog.force_close();
    };
    if (dialog.get_mapped()) report();
    else dialog.connect('map', () => GLib.idle_add(GLib.PRIORITY_LOW, () => (report(), GLib.SOURCE_REMOVE)));
});
app.run([System.programInvocationName]);
