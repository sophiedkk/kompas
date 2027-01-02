import Adw from 'gi://Adw';
import type Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { addressParts } from './address-parts.js';
import { WEB_SEARCH_URL_KEY } from './lib/settings.js';
import { isSearchTemplate } from './lib/web-search.js';
import { announce, setInvalid } from './prefs-list.js';

/**
 * The web search address (docs/architecture.md section 9.2). The handler on `settings` is added
 * to `handlers`, which the window disconnects when it closes.
 */
export function webSearchGroup(settings: Gio.Settings, handlers: number[]): Adw.PreferencesGroup {
    const hint = _('Where the “Search the Web for” row looks, with %s for what you type');
    const group = new Adw.PreferencesGroup({ title: _('Web Search'), description: hint });
    // NOTE: AdwEntryRow shows its apply button only for text you edit (adw-entry-row.c,
    // libadwaita 1.10.0), and `error` is its style class for invalid input.
    const row = new Adw.EntryRow({
        name: 'kompas-web-search-row',
        title: _('Address'),
        show_apply_button: true,
        input_purpose: Gtk.InputPurpose.URL,
    });
    const accept = (): void => {
        setInvalid(row, false);
        group.description = hint;
    };
    // Setting the same text again would count as an edit and bring the apply button back.
    const show = (value: string): void => {
        if (row.text !== value) row.text = value;
    };
    show(settings.get_string(WEB_SEARCH_URL_KEY));
    row.connect('changed', accept);
    row.connect('apply', () => {
        const value = row.text.trim();
        if (!isSearchTemplate(value, addressParts)) {
            const why = _('Not saved: use an http or https address that holds %s once');
            group.description = why;
            // The group draws its description itself, so no relation can name its label.
            setInvalid(row, true);
            announce(row, why);
            return;
        }
        show(value);
        settings.set_string(WEB_SEARCH_URL_KEY, value);
    });
    handlers.push(
        settings.connect(`changed::${WEB_SEARCH_URL_KEY}`, () => {
            show(settings.get_string(WEB_SEARCH_URL_KEY));
        }),
    );
    group.add(row);
    return group;
}
