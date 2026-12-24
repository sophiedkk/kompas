import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { type Alias, parseAliasEntries, readAliases } from './lib/aliases.js';
import { warn } from './lib/log.js';
import { toRequestEntry } from './lib/prefs-request.js';
import { ALIASES_KEY, PREFS_REQUEST_KEY } from './lib/settings.js';
import type { AliasHost } from './result.js';

/** The aliases of the settings, and Set Alias (docs/architecture.md section 10.10). */
export function aliasHost(settings: Gio.Settings, openPreferences: () => void): AliasHost {
    return {
        read(): readonly Alias[] {
            const value: unknown = settings.get_value(ALIASES_KEY).deepUnpack();
            const { aliases, skipped } = readAliases(parseAliasEntries(value));
            // A count only: an alias or a name is the user's own.
            if (skipped > 0) warn(`aliases: skipped ${String(skipped)} invalid aliases`);
            return aliases;
        },
        setAlias({ id, name }): void {
            // NOTE: openPreferences() takes no argument (js/extensions/extension.js, GNOME Shell
            // 51.2), so the window reads what to open from this key.
            const entry = toRequestEntry({ kind: 'alias', id, name, time: Date.now() });
            settings.set_value(PREFS_REQUEST_KEY, new GLib.Variant('(sssx)', entry));
            openPreferences();
        },
    };
}
