import type Gio from 'gi://Gio';

import { type Alias, parseAliasEntries, readAliases } from './lib/aliases.js';
import { warn } from './lib/log.js';
import type { RequestKind } from './lib/prefs-request.js';
import { ALIASES_KEY } from './lib/settings.js';
import { writeRequest } from './preferences-window.js';
import type { AliasHost } from './result.js';

/** The aliases of the settings, Set Alias and Set Hotkey (docs/architecture.md section 10.10). */
export function aliasHost(settings: Gio.Settings, showPreferences: () => void): AliasHost {
    const ask = (kind: RequestKind, { id, name }: { id: string; name: string }): void => {
        writeRequest(settings, kind, { id, name });
        showPreferences();
    };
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
