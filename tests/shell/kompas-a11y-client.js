// Invented client for the headless shell harness (docs/architecture.md section 13.2). It builds
// parts of the installed extension's preferences (its folder is the argument) in a window of its
// own, over settings held in memory, and prints what they tell a screen reader as one line of
// JSON. The modules take gettext from GNOME Shell's preferences service, which this stands in for.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

const [directory] = System.programArgs;
if (!directory) throw new Error('kompas-a11y-client.js needs the extension folder as its argument');

Gio.Resource.load('/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource')._register();
const { extensionManager } = await import('resource:///org/gnome/Shell/Extensions/js/extensionsService.js');
const stateObj = { gettext: (text) => text, ngettext: (one, many, n) => (n === 1 ? one : many), pgettext: (_context, text) => text };
extensionManager.lookup = () => ({ stateObj });

const load = (name) => import(GLib.filename_to_uri(GLib.build_filenamev([directory, `${name}.js`]), null));
const { listGroup } = await load('prefs-list');
const { webSearchGroup } = await load('prefs-web-search');
const { quickLinksGroup } = await load('prefs-quick-links');
const { captureShortcut } = await load('prefs-capture');
const { hotkeyDialog } = await load('prefs-hotkeys');

// What the preferences announced and the names they gave, in order.
const announced = [];
const named = [];
const { announce, update_property: updateProperty } = Gtk.Accessible.prototype;
// GJS puts an interface's method on the first prototype that is asked for it, so each class the
// preferences call these on gets the recording one of its own.
for (const { prototype } of [Adw.EntryRow, Gtk.Label, Gtk.Button]) {
    prototype.announce = function (text, priority) {
        announced.push(text);
        announce.call(this, text, priority);
    };
    prototype.update_property = function (properties, values) {
        const label = properties.indexOf(Gtk.AccessibleProperty.LABEL);
        if (label >= 0) named.push(values[label]);
        updateProperty.call(this, properties, values);
    };
}
const heard = () => announced.splice(0);

// The widgets under `widget`, `widget` included.
function walk(widget, found = []) {
    found.push(widget);
    for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) walk(child, found);
    return found;
}

// Whether the text field of an entry row is marked invalid, and says which label tells why.
function marked(row) {
    const text = row.get_delegate();
    return {
        invalid: Gtk.test_accessible_has_state(text, Gtk.AccessibleState.INVALID),
        message: Gtk.test_accessible_has_relation(text, Gtk.AccessibleRelation.ERROR_MESSAGE),
    };
}

// Presses a key that cannot be a shortcut, as the dialog's key controller gets it.
function pressLetter(dialog) {
    const controllers = dialog.observe_controllers();
    for (let index = 0; index < controllers.get_n_items(); index++) {
        const controller = controllers.get_item(index);
        if (controller instanceof Gtk.EventControllerKey && controller.propagation_phase === Gtk.PropagationPhase.CAPTURE)
            controller.emit('key-pressed', 'a'.charCodeAt(0), 0, 0);
    }
}

function extensionSettings() {
    const source = Gio.SettingsSchemaSource.new_from_directory(GLib.build_filenamev([directory, 'schemas']), Gio.SettingsSchemaSource.get_default(), false);
    const schema = source.lookup('org.gnome.shell.extensions.kompas', false);
    return new Gio.Settings({ settings_schema: schema, backend: Gio.memory_settings_backend_new() });
}

function webSearch(settings) {
    const group = webSearchGroup(settings, []);
    const row = walk(group).find((widget) => widget instanceof Adw.EntryRow);
    const apply = (text) => {
        row.text = text;
        row.emit('apply');
        return { heard: heard(), ...marked(row) };
    };
    const refused = apply('zq nowhere');
    const again = apply('zq nowhere');
    const saved = apply('https://example.org/?q=%s');
    return { refused, again, saved };
}

function quickLink(window, settings) {
    const group = quickLinksGroup(window, settings, []);
    window.content.add(group);
    group.header_suffix.emit('clicked');
    const dialog = window.visible_dialog;
    const [name, , address] = walk(dialog).filter((widget) => widget instanceof Adw.EntryRow);
    const type = (row, text) => {
        row.text = text;
        return { heard: heard(), ...marked(address) };
    };
    const opened = { heard: heard(), ...marked(address) };
    type(name, 'Zq Link');
    const wrong = type(address, 'zq');
    const stillWrong = type(address, 'zqzq');
    const right = type(address, 'https://example.org/');
    dialog.force_close();
    return { opened, wrong, stillWrong, right };
}

function shortcuts(window, settings) {
    captureShortcut(window, settings);
    const capture = window.visible_dialog;
    pressLetter(capture);
    pressLetter(capture);
    const toggle = heard();
    capture.force_close();
    const sets = [];
    hotkeyDialog({ window, settings, sets, cancellable: new Gio.Cancellable() })({ id: 'zq.desktop', name: 'Zq App' });
    const hotkey = window.visible_dialog;
    heard();
    pressLetter(hotkey);
    pressLetter(hotkey);
    const refused = heard();
    hotkey.force_close();
    return { toggle, hotkey: refused };
}

function removeNames(settings) {
    named.length = 0;
    const entry = (title) => ({ title, subtitle: '', remove: () => {} });
    listGroup({ title: 'Zq', description: '', settings, keys: [], handlers: [], entries: () => [entry('Zq First'), entry('Zq $& Second')] });
    return named.splice(0);
}

const app = new Adw.Application({ application_id: 'local.kompas.A11y', flags: Gio.ApplicationFlags.NON_UNIQUE });
app.connect('activate', () => {
    const window = new Adw.ApplicationWindow({ application: app, title: 'Kompas Accessibility', default_width: 600, default_height: 700 });
    window.add_toast = () => {};
    window.content = new Adw.PreferencesPage();
    window.present();
    const settings = extensionSettings();
    print(
        JSON.stringify({
            web: webSearch(settings),
            link: quickLink(window, settings),
            shortcuts: shortcuts(window, settings),
            names: removeNames(settings),
        }),
    );
    app.quit();
});
app.run([System.programInvocationName]);
