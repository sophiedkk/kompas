import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { type Alias, parseAliasEntries, readAliases } from './lib/aliases.js';
import { warn } from './lib/log.js';
import { type RequestKind, toRequestEntry } from './lib/prefs-request.js';
import { ALIASES_KEY, PREFS_REQUEST_KEY } from './lib/settings.js';
import type { AliasHost } from './result.js';

/** Asks the preferences to open something for one result (docs/architecture.md section 10.10). */
export function prefsAsk(
    settings: Gio.Settings,
    showPreferences: () => void,
): (kind: RequestKind, item: { readonly id: string; readonly name: string }) => void {
    return (kind, { id, name }) => {
        // NOTE: docs/architecture.md section 10.10: the call that opens the window carries no
        // request, so the window reads what to open from this key.
        const entry = toRequestEntry({ kind, id, name, time: Date.now() });
        settings.set_value(PREFS_REQUEST_KEY, new GLib.Variant('(sssx)', entry));
        showPreferences();
    };
}

/** The aliases of the settings, Set Alias and Set Hotkey (docs/architecture.md section 10.10). */
export function aliasHost(settings: Gio.Settings, showPreferences: () => void): AliasHost {
    const ask = prefsAsk(settings, showPreferences);
    return {
        read(): readonly Alias[] {
            const value: unknown = settings.get_value(ALIASES_KEY).deepUnpack();
            const { aliases, skipped } = readAliases(parseAliasEntries(value));
            // A count only: an alias or a name is the user's own.
            if (skipped > 0) warn(`aliases: skipped ${String(skipped)} invalid aliases`);
            return aliases;
        },
        setAlias: (item) => {
            ask('alias', item);
        },
        setHotkey: (item) => {
            ask('hotkey', item);
        },
    };
}
