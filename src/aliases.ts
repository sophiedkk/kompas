import type Gio from 'gi://Gio';

import { type Alias, parseAliasEntries, readAliases } from './lib/aliases.js';
import { warn } from './lib/log.js';
import type { RequestKind } from './lib/prefs-request.js';
import { ALIASES_KEY } from './lib/settings.js';
import { writeRequest } from './preferences-window.js';
import type { AliasHost } from './result.js';

/** Asks the preferences to open something for one result (docs/architecture.md section 10.10). */
export function prefsAsk(
    settings: Gio.Settings,
    showPreferences: () => void,
): (kind: RequestKind, item: { readonly id: string; readonly name: string }) => void {
    return (kind, { id, name }) => {
        writeRequest(settings, kind, { id, name });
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
