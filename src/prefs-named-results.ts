import type Adw from 'gi://Adw';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { ALIASES_KEY, HOTKEY_SLOTS, HOTKEYS_KEY } from './lib/settings.js';
import { aliasEntries } from './prefs-aliases.js';
import { type HotkeyContext, hotkeyEntries } from './prefs-hotkeys.js';
import { listGroup } from './prefs-list.js';

/**
 * The aliases and hotkeys (docs/architecture.md section 10.10). They are set from the popup,
 * so the group has no Add button. The handlers on the settings are added to `handlers`.
 */
export function namedResultsGroup(
    context: HotkeyContext,
    handlers: number[],
): Adw.PreferencesGroup {
    const { window, settings } = context;
    return listGroup({
        title: _('Aliases and hotkeys'),
        description: _(
            'Short names and keyboard shortcuts for your results. To add one, open a result’s actions in Kompas and choose Set Alias… or Set Hotkey…',
        ),
        settings,
        keys: [ALIASES_KEY, HOTKEYS_KEY, ...HOTKEY_SLOTS],
        handlers,
        entries: () => [...aliasEntries(window, settings), ...hotkeyEntries(context)],
    });
}
