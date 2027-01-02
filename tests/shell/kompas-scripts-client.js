// Invented client for the headless shell harness (docs/architecture.md section 13.2). It builds
// the Scripts group of the installed extension (its folder is the argument) in a window of its
// own, over the throwaway session's folder and settings. It reads one command as a line of JSON
// from stdin and answers each with one line of JSON, so a check can drive it with real keys.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

const [directory] = System.programArgs;
if (!directory) throw new Error('kompas-scripts-client.js needs the extension folder as its argument');
const load = (name) => import(GLib.filename_to_uri(GLib.build_filenamev([directory, `${name}.js`]), null));
const { scriptsPrefs } = await load('prefs-scripts');
const { scriptsFolder } = await load('script-files');

function extensionSettings() {
    const source = Gio.SettingsSchemaSource.new_from_directory(GLib.build_filenamev([directory, 'schemas']), Gio.SettingsSchemaSource.get_default(), false);
    return new Gio.Settings({ settings_schema: source.lookup('org.gnome.shell.extensions.kompas', false) });
}

// The widgets under `widget`, `widget` included.
function walk(widget, found = []) {
    found.push(widget);
    for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) walk(child, found);
    return found;
}

// Whether `widget` and its parents up to `top` are all set to show.
function shows(widget, top) {
    for (let at = widget; at !== null && at !== top; at = at.get_parent()) {
        if (!at.visible) return false;
    }
    return true;
}

// The accessible name each button was given.
const names = new WeakMap();
const { update_property: updateProperty } = Gtk.Accessible.prototype;
Gtk.Button.prototype.update_property = function (properties, values) {
    names.set(this, values[properties.indexOf(Gtk.AccessibleProperty.LABEL)]);
    updateProperty.call(this, properties, values);
};

const app = new Adw.Application({ application_id: 'local.kompas.Scripts', flags: Gio.ApplicationFlags.NON_UNIQUE });

app.connect('activate', () => {
    app.hold();
    const window = new Adw.ApplicationWindow({ application: app, title: 'Kompas Scripts', default_width: 720, default_height: 760 });
    const overlay = new Adw.ToastOverlay();
    const toasts = [];
    window.add_toast = (toast) => {
        toasts.push(toast);
        overlay.add_toast(toast);
    };
    // A right-to-left session.
    if (GLib.getenv('ZQ_RTL')) Gtk.Widget.set_default_direction(Gtk.TextDirection.RTL);
    // A system whose inotify instances are all in use.
    if (GLib.getenv('ZQ_NO_MONITOR')) {
        Gio._LocalFilePrototype.monitor_directory = () => {
            throw new Error('an invented monitor failure');
        };
    }
    const settings = extensionSettings();
    const texts = { gettext: (text) => text, ngettext: (one, many, n) => (n === 1 ? one : many) };
    const prefs = scriptsPrefs({ window, settings, folder: scriptsFolder(), texts });
    const page = new Adw.PreferencesPage();
    page.add(prefs.group);
    overlay.child = page;
    window.content = overlay;
    window.present();

    const rows = () => walk(prefs.group).filter((widget) => widget instanceof Adw.ActionRow && shows(widget, prefs.group));
    const rowTitled = (title) => {
        const row = rows().find((candidate) => candidate.title === title);
        if (row === undefined) throw new Error(`no row ${title}`);
        return row;
    };
    const buttonIn = (widget) => walk(widget).find((child) => child instanceof Gtk.Button && shows(child, widget));

    const named = (name) => {
        const dialog = window.visible_dialog;
        return dialog === null ? null : (walk(dialog).find((widget) => widget.name === name) ?? null);
    };

    // The text of the view, and the stretches that carry the mark's tag.
    const viewText = (view) => {
        const { buffer } = view;
        const [start, end] = buffer.get_bounds();
        const tag = buffer.tag_table.lookup('mark');
        const marks = [];
        const at = start.copy();
        while (at.has_tag(tag) || at.forward_to_tag_toggle(tag)) {
            const from = at.copy();
            at.forward_to_tag_toggle(tag);
            marks.push(buffer.get_text(from, at, true));
        }
        return { text: buffer.get_text(start, end, true), marks };
    };

    // The visual lines in sight: the stored line of each, and where it starts.
    const visualLines = (view) => {
        const visible = view.get_visible_rect();
        const [iter] = view.get_line_at_y(visible.y);
        const found = [];
        for (;;) {
            const box = view.get_iter_location(iter);
            if (box.y >= visible.y + visible.height) break;
            const [, y] = view.buffer_to_window_coords(Gtk.TextWindowType.LEFT, 0, box.y);
            found.push({ line: iter.get_line() + 1, first: iter.starts_line(), x: box.x, y });
            if (!view.forward_display_line(iter)) break;
        }
        return found;
    };

    const gutter = (view) => {
        const numbers = walk(view).find((widget) => widget.name === 'kompas-script-numbers');
        const [, bounds] = numbers.compute_bounds(view);
        const rtlSession = window.get_direction() === Gtk.TextDirection.RTL;
        return { numbers: numbers.drawn, gutterX: bounds.get_x(), gutterWidth: bounds.get_width(), rtlSession };
    };

    const focusName = () => {
        for (let at = window.get_focus(); at !== null; at = at.get_parent()) {
            if (at.name.startsWith('kompas-')) return at.name;
        }
        return null;
    };

    const dialogState = () => {
        const view = named('kompas-script-text');
        if (view === null) return null;
        const facts = named('kompas-script-facts');
        return {
            title: window.visible_dialog.title,
            name: named('kompas-script-name').label,
            facts: facts.label,
            rightToLeft: named('kompas-script-rtl').visible,
            mixed: named('kompas-script-mixed').visible,
            encoding: named('kompas-script-encoding').visible,
            lookAlikes: named('kompas-script-look-alikes').visible,
            visual: visualLines(view),
            ...gutter(view),
            pending: named('kompas-script-pending').opacity > 0,
            approve: named('kompas-script-approve').sensitive,
            editable: view.editable,
            caret: view.cursor_visible,
            monospace: view.monospace,
            scrolled: view.vadjustment.value,
            height: view.vadjustment.page_size,
            ...viewText(view),
        };
    };

    const state = () => ({
        rows: rows().map((row) => ({
            title: row.title,
            subtitle: row.subtitle,
            activatable: row.activatable,
            remove: buttonIn(row) !== undefined,
            removeName: names.get(buttonIn(row)) ?? null,
        })),
        description: prefs.group.description,
        dialog: dialogState(),
        dialogs: window.get_dialogs().get_n_items(),
        focus: focusName(),
        active: window.is_active,
        toasts: toasts.map((toast) => toast.title),
    });

    const commands = {
        state: () => {},
        // As when the window takes the focus again.
        refocus: () => window.notify('is-active'),
        activate: (title) => rowTitled(title).activate(),
        // Makes the check of one file's type and mode fail.
        failQuery: (fileName) => {
            const query = Gio._LocalFilePrototype.query_info_async;
            Gio._LocalFilePrototype.query_info_async = function (...args) {
                if (this.get_basename() === fileName) throw new Error('an invented query failure');
                return query.apply(this, args);
            };
            settings.set_value('scripts', new GLib.Variant('a(ss)', [[fileName, '0']]));
        },
        review: (fileName) => prefs.review(fileName),
        remove: (title) => buttonIn(rowTitled(title)).emit('clicked'),
        undo: () => toasts.at(-1).emit('button-clicked'),
        folder: () => walk(prefs.group).find((widget) => widget.name === 'kompas-script-folder').emit('clicked'),
        close: () => window.visible_dialog?.force_close(),
        // Makes the next reads of a file's bytes, or of the folder, fail.
        failReads: () => {
            Gio.InputStream.prototype.read_bytes_async = () => {
                throw new Error('an invented read failure');
            };
            prefs.review('zq-unread');
        },
        failFolder: () => {
            Gio._LocalFilePrototype.enumerate_children_async = () => {
                throw new Error('an invented folder failure');
            };
            settings.set_value('scripts', new GLib.Variant('a(ss)', [['zq-none', '0']]));
        },
        quit: () => {
            prefs.destroy();
            app.quit();
        },
    };

    // An idle of the lowest priority runs after GTK measured every line and read its events.
    const settled = () =>
        new Promise((resolve) => {
            GLib.timeout_add(GLib.PRIORITY_LOW, 50, () => {
                GLib.idle_add(GLib.PRIORITY_LOW + 10, () => {
                    resolve();
                    return GLib.SOURCE_REMOVE;
                });
                return GLib.SOURCE_REMOVE;
            });
        });

    const input = new Gio.DataInputStream({ base_stream: new GioUnix.InputStream({ fd: 0, close_fd: false }) });
    const next = () => {
        input.read_line_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
            const [line] = input.read_line_finish_utf8(result);
            if (line === null) {
                commands.quit();
                return;
            }
            const [command, argument] = JSON.parse(line);
            const answer = async () => {
                commands[command](argument);
                if (command === 'quit') return;
                await prefs.reading();
                await settled();
                print(JSON.stringify(state()));
                next();
            };
            answer().catch((error) => print(JSON.stringify({ error: String(error) })));
        });
    };
    next();
});

// run() would hold the promise jobs back, as the module already awaited above
// (https://gjs.guide/guides/gjs/asynchronous-programming.html#the-main-loop).
await app.runAsync([]);
