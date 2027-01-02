import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {
    gettext as _,
    ngettext,
    ExtensionPreferences,
} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
    EMPTY_STATE_KEY,
    EMPTY_STATES,
    type EmptyState,
    parseEmptyState,
} from './lib/empty-state.js';
import { error, warn } from './lib/log.js';
import { isScriptResultId, scriptFileName } from './lib/result-id.js';
import { integerRange, LIST_ROWS_KEY, POPUP_WIDTH_KEY, TOGGLE_KEY } from './lib/settings.js';
import { findClashLabels } from './lib/shortcut-check.js';
import { aliasDialog } from './prefs-aliases.js';
import { prefsBindingSets } from './prefs-bindings.js';
import { captureShortcut } from './prefs-capture.js';
import { clipboardGroup } from './prefs-clipboard.js';
import { hotkeyDialog } from './prefs-hotkeys.js';
import { keyboardGroup } from './prefs-keyboard.js';
import { namedResultsGroup } from './prefs-named-results.js';
import { quickLinksGroup } from './prefs-quick-links.js';
import { handleRequests } from './prefs-requests.js';
import { scriptsPrefs } from './prefs-scripts.js';
import { snippetsGroup } from './prefs-snippets.js';
import { webSearchGroup } from './prefs-web-search.js';
import { releaseSettings } from './release-settings.js';
import { scriptsFolder } from './script-files.js';

function emptyStateLabel(state: EmptyState): string {
    switch (state) {
        case 'recent':
            return _('Recent Results');
        case 'nothing':
            return _('Nothing');
        case 'favourites':
            return _('Favorite Apps');
    }
}

/** Reads the (min, max) of an integer key from its schema range. */
function keyRange(settings: Gio.Settings, key: string): [number, number] {
    // NOTE: get_range() returns ('range', <(min, max)>) for a key with a <range>
    // (https://docs.gtk.org/gio/method.SettingsSchemaKey.get_range.html).
    const bounds = settings.settings_schema
        .get_key(key)
        .get_range()
        .get_child_value(1)
        .get_variant()
        .deepUnpack();
    return integerRange(key, bounds);
}

/** A spin row bound to an integer key, with its limits read from the schema. */
function spinRow(
    settings: Gio.Settings,
    key: string,
    step: number,
    labels: { title: string; subtitle: string },
): Adw.SpinRow {
    const [min, max] = keyRange(settings, key);
    const row = Adw.SpinRow.new_with_range(min, max, step);
    row.title = labels.title;
    row.subtitle = labels.subtitle;
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

/** The preferences window (docs/architecture.md section 9.2). */
export default class KompasPreferences extends ExtensionPreferences {
    // NOTE: ExtensionPrefsDialog in js/extensionPrefsDialog.js (org.gnome.Shell.Extensions,
    // tag 51.2) is an Adw.PreferencesWindow, deprecated in libadwaita 1.6 but what the host passes.
    // eslint-disable-next-line @typescript-eslint/no-deprecated, max-lines-per-function -- the host creates this type; a flat list of widgets, read top to bottom
    override fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
        const settings = this.getSettings();
        // NOTE: docs/architecture.md section 4.3: the preferences process has no signal
        // tracker, so each handler is connected with connect() and dropped on close-request.
        const handlers: number[] = [];
        const cancellable = new Gio.Cancellable();
        const sets = prefsBindingSets(this.uuid, cancellable);

        const page = new Adw.PreferencesPage({
            title: _('General'),
            icon_name: 'preferences-system-symbolic',
        });

        const shortcutGroup = new Adw.PreferencesGroup({ title: _('Shortcut') });
        const shortcutLabel = new Adw.ShortcutLabel({
            disabled_text: _('Disabled'),
            valign: Gtk.Align.CENTER,
        });
        const shortcutRow = new Adw.ActionRow({
            name: 'kompas-shortcut-row',
            title: _('Open Kompas'),
            activatable: true,
        });
        shortcutRow.add_suffix(shortcutLabel);
        shortcutRow.connect('activated', () => {
            captureShortcut(window, settings);
        });
        shortcutGroup.add(shortcutRow);
        page.add(shortcutGroup);

        let check = 0;
        const showShortcut = (): void => {
            const own = settings.get_strv(TOGGLE_KEY);
            shortcutLabel.accelerator = own[0] ?? '';
            shortcutRow.subtitle = '';
            const current = ++check;
            findClashLabels(own, sets, (line) => {
                if (!cancellable.is_cancelled()) warn(line);
            })
                .then((labels) => {
                    if (current !== check || labels.length === 0) return;
                    shortcutRow.subtitle = `${_('Also used by:')} ${labels.join(', ')}`;
                })
                .catch((thrown: unknown) => {
                    error(`shortcut check failed: ${String(thrown)}`);
                });
        };
        handlers.push(settings.connect(`changed::${TOGGLE_KEY}`, showShortcut));
        showShortcut();

        const resultsGroup = new Adw.PreferencesGroup({ title: _('Results') });
        const emptyRow = new Adw.ComboRow({
            title: _('Before You Type'),
            subtitle: _('What Kompas lists while the search is empty'),
            model: Gtk.StringList.new(EMPTY_STATES.map(emptyStateLabel)),
        });
        const showEmptyState = (): void => {
            emptyRow.selected = EMPTY_STATES.indexOf(
                parseEmptyState(settings.get_string(EMPTY_STATE_KEY)),
            );
        };
        showEmptyState();
        emptyRow.connect('notify::selected', () => {
            const state = EMPTY_STATES[emptyRow.selected];
            if (state !== undefined && state !== settings.get_string(EMPTY_STATE_KEY))
                settings.set_string(EMPTY_STATE_KEY, state);
        });
        handlers.push(settings.connect(`changed::${EMPTY_STATE_KEY}`, showEmptyState));
        resultsGroup.add(emptyRow);

        const spinRows = [
            spinRow(settings, POPUP_WIDTH_KEY, 5, {
                title: _('Popup Width'),
                subtitle: _('In units of the text size'),
            }),
            spinRow(settings, LIST_ROWS_KEY, 1, {
                title: _('Height of the List'),
                subtitle: _('The list scrolls when it is taller'),
            }),
        ];
        for (const row of spinRows) resultsGroup.add(row);
        page.add(resultsGroup);
        page.add(webSearchGroup(settings, handlers));
        page.add(quickLinksGroup(window, settings, handlers));
        page.add(snippetsGroup(window, settings, handlers));
        const texts = { gettext: _, ngettext };
        const scripts = scriptsPrefs({ window, settings, folder: scriptsFolder(), texts });
        page.add(scripts.group);
        page.add(clipboardGroup(window, settings, handlers));
        const hotkeys = { window, settings, sets, cancellable };
        page.add(namedResultsGroup(hotkeys, handlers));
        const keyboard = keyboardGroup(window, _);
        page.add(keyboard.group);

        // eslint-disable-next-line @typescript-eslint/no-deprecated -- the host's window type
        window.add(page);
        // Last, because a waiting request presents the window with its dialog.
        handleRequests(window, settings, handlers, {
            alias: aliasDialog(window, settings),
            hotkey: hotkeyDialog(hotkeys),
            script: ({ id }) => {
                if (isScriptResultId(id)) scripts.review(scriptFileName(id));
            },
            keys: keyboard.show,
        });

        window.connect('close-request', () => {
            cancellable.cancel();
            scripts.destroy();
            for (const id of handlers) settings.disconnect(id);
            for (const row of spinRows) Gio.Settings.unbind(row, 'value');
            releaseSettings(settings);
            return false;
        });
        return Promise.resolve();
    }
}
