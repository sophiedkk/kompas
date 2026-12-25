import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { fold } from './lib/match.js';
import { CLIPBOARD_HISTORY_KEY, CLIPBOARD_SKIP_APPS_KEY } from './lib/settings.js';
import {
    type Host,
    type ListEntry,
    listGroup,
    type ListStore,
    removeWithUndo,
} from './prefs-list.js';

interface Context {
    readonly window: Host;
    readonly store: ListStore<string>;
}

function appStore(settings: Gio.Settings): ListStore<string> {
    return {
        read: () => settings.get_strv(CLIPBOARD_SKIP_APPS_KEY),
        write: (ids) => {
            settings.set_strv(CLIPBOARD_SKIP_APPS_KEY, [...ids]);
        },
        same: (a, b) => a === b,
    };
}

// The installed apps that a launcher shows, by name, without those listed already.
function appsToAdd(listed: readonly string[]): { id: string; app: Gio.AppInfo }[] {
    return Gio.AppInfo.get_all()
        .flatMap((app) => {
            const id = app.get_id();
            return id === null || !app.should_show() || listed.includes(id) ? [] : [{ id, app }];
        })
        .sort((a, b) => a.app.get_display_name().localeCompare(b.app.get_display_name()));
}

function appRow(app: Gio.AppInfo, id: string, choose: () => void): Adw.ActionRow {
    const row = new Adw.ActionRow({
        use_markup: false,
        title: app.get_display_name(),
        subtitle: id,
        activatable: true,
    });
    const gicon = app.get_icon();
    row.add_prefix(
        new Gtk.Image(
            gicon === null ? { icon_name: 'application-x-executable-symbolic' } : { gicon },
        ),
    );
    row.connect('activated', choose);
    return row;
}

// A list of the apps with a search entry above it; choosing one adds it and closes.
function addAppDialog({ window, store }: Context): void {
    const search = new Gtk.SearchEntry({ placeholder_text: _('Search apps') });
    const list = new Gtk.ListBox({
        selection_mode: Gtk.SelectionMode.NONE,
        valign: Gtk.Align.START,
        css_classes: ['boxed-list'],
    });
    list.set_placeholder(
        new Gtk.Label({ label: _('No apps found'), margin_top: 12, margin_bottom: 12 }),
    );
    const header = new Adw.HeaderBar();
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        margin_start: 12,
        margin_end: 12,
        margin_bottom: 12,
    });
    const view = new Adw.ToolbarView({ content: box });
    view.add_top_bar(header);
    const dialog = new Adw.Dialog({
        title: _('Add App to Skip'),
        content_width: 480,
        content_height: 560,
        child: view,
    });
    const names = new Map<Gtk.ListBoxRow, string>();
    for (const { id, app } of appsToAdd(store.read())) {
        const row = appRow(app, id, () => {
            store.write([...store.read(), id]);
            dialog.close();
        });
        names.set(row, fold(app.get_display_name()));
        list.append(row);
    }
    list.set_filter_func((row) => names.get(row)?.includes(fold(search.text.trim())) ?? false);
    search.connect('search-changed', () => {
        list.invalidate_filter();
    });
    box.append(search);
    box.append(
        new Gtk.ScrolledWindow({
            child: list,
            vexpand: true,
            hscrollbar_policy: Gtk.PolicyType.NEVER,
        }),
    );
    dialog.focus_widget = search;
    dialog.present(window);
}

// An app that is not installed any more is listed by its id.
function appEntry(context: Context, id: string): ListEntry {
    const app = Gio.AppInfo.get_all().find((candidate) => candidate.get_id() === id);
    return {
        title: app?.get_display_name() ?? id,
        subtitle: app === undefined ? _('Not installed') : id,
        remove: () => {
            removeWithUndo(context.window, context.store, id, _('App removed'));
        },
    };
}

function historySwitch(settings: Gio.Settings, handlers: number[]): Adw.SwitchRow {
    const row = new Adw.SwitchRow({
        name: 'kompas-clipboard-switch',
        title: _('Keep a clipboard history'),
        subtitle: _(
            'An app that does not mark a password as secret gives Kompas no way to tell, so the history keeps it.',
        ),
    });
    const show = (): void => {
        row.active = settings.get_boolean(CLIPBOARD_HISTORY_KEY);
    };
    show();
    row.connect('notify::active', () => {
        if (row.active !== settings.get_boolean(CLIPBOARD_HISTORY_KEY))
            settings.set_boolean(CLIPBOARD_HISTORY_KEY, row.active);
    });
    handlers.push(settings.connect(`changed::${CLIPBOARD_HISTORY_KEY}`, show));
    return row;
}

/**
 * The clipboard history's switch and the apps it skips (docs/architecture.md section 10.11).
 * The handlers on `settings` are added to `handlers`, which the window disconnects when it
 * closes.
 */
export function clipboardGroup(
    window: Host,
    settings: Gio.Settings,
    handlers: number[],
): Adw.PreferencesGroup {
    const context = { window, store: appStore(settings) };
    const description = [
        _('The last 50 texts and images you copy, kept in memory until you log out.'),
        _(
            'Kompas skips what you copy while an app below has the focus. This is a best guess, because the clipboard does not say which app a copy comes from.',
        ),
    ].join('\n');
    return listGroup({
        title: _('Clipboard history'),
        description,
        settings,
        keys: [CLIPBOARD_SKIP_APPS_KEY],
        handlers,
        lead: historySwitch(settings, handlers),
        add: () => {
            addAppDialog(context);
        },
        addLabel: _('Add App to Skip'),
        entries: () => context.store.read().map((id) => appEntry(context, id)),
    });
}
