// Invented client for the headless shell harness (docs/architecture.md section 13.2).
// It opens two Gtk 4 windows with fixed titles and quits when the last one closes.
// The application id matches the desktop file the harness writes, so the shell's
// window tracker gives both windows that app.

import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

const TITLES = ['Kompas Window Alpha', 'Kompas Window Beta'];

const app = new Gtk.Application({
    application_id: 'local.kompas.TestWindow',
    flags: Gio.ApplicationFlags.NON_UNIQUE,
});
app.connect('activate', () => {
    for (const title of TITLES) new Gtk.ApplicationWindow({ application: app, title, default_width: 320, default_height: 200 }).present();
});
app.run([System.programInvocationName, ...System.programArgs]);
