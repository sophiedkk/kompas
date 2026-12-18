// Invented client for the paste back checks of the headless shell harness
// (docs/architecture.md section 13.2). It opens one Gtk 4 window with a text field and
// writes the field's text to the file named by its first argument on every change, so
// the test extension can read back what a paste delivered.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

const [path] = System.programArgs;
if (!path) throw new Error('kompas-paste-entry.js needs the output path as its argument');

const app = new Gtk.Application({
    application_id: 'local.kompas.PasteEntry',
    flags: Gio.ApplicationFlags.NON_UNIQUE,
});
app.connect('activate', () => {
    const entry = new Gtk.Entry();
    entry.connect('changed', () => {
        GLib.file_set_contents(path, entry.get_text());
    });
    const window = new Gtk.ApplicationWindow({ application: app, title: 'Kompas Paste Entry', default_width: 320, default_height: 120, child: entry });
    window.present();
    entry.grab_focus();
});
app.run([System.programInvocationName]);
