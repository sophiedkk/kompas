// NOTE: docs/architecture.md section 9.1: the schema and the code use one constant for each
// key name, because a keybinding key missing from the schema aborts the shell.
/** The keybinding key and the binding name that open Kompas. */
export const TOGGLE_KEY = 'kompas-toggle';
/** The popup's width in em (docs/architecture.md section 9.1). */
export const POPUP_WIDTH_KEY = 'popup-width';
/** The list's height, in units of 3.75em (docs/architecture.md section 9.1). */
export const LIST_ROWS_KEY = 'list-rows';
/** The address of the web search, with `%s` for the query (docs/architecture.md section 10.3). */
export const WEB_SEARCH_URL_KEY = 'web-search-url';

/** The quick links, each a name, a keyword and an address (docs/architecture.md section 10.7). */
export const QUICK_LINKS_KEY = 'quick-links';

/** The snippets, each an id, a name and a text (docs/architecture.md section 10.9). */
export const SNIPPETS_KEY = 'snippets';

/** The approved scripts, each a file name and a SHA-256 (docs/architecture.md section 10.14). */
export const SCRIPTS_KEY = 'scripts';

/** The aliases, each an alias, a result id and a name (docs/architecture.md section 10.10). */
export const ALIASES_KEY = 'aliases';

/** The hotkeys, each a slot key, a result id and a name (docs/architecture.md section 10.10). */
export const HOTKEYS_KEY = 'hotkeys';

// NOTE: docs/architecture.md section 10.10: Mutter takes a key's name as the name of its
// binding, so each hotkey needs a schema key of its own.
/** The ten keys that hold the keystroke of one hotkey each. */
export const HOTKEY_SLOTS: readonly string[] = Array.from(
    { length: 10 },
    (_, index) => `kompas-hotkey-${String(index + 1)}`,
);

/** Whether the notification of the first run was dealt with (section 4.8). */
export const WELCOME_SHOWN_KEY = 'welcome-shown';

/** Whether Kompas keeps a clipboard history (docs/architecture.md section 10.11). */
export const CLIPBOARD_HISTORY_KEY = 'clipboard-history';

/** The desktop ids of the apps whose copies the history skips (section 10.11). */
export const CLIPBOARD_SKIP_APPS_KEY = 'clipboard-skip-apps';

/** What the preferences are asked to open, as kind, result id, name and time (section 10.10). */
export const PREFS_REQUEST_KEY = 'prefs-request';

/** Narrows the unpacked `(min, max)` of a schema key's range; `key` names it in the error. */
export function integerRange(key: string, bounds: unknown): [number, number] {
    if (Array.isArray(bounds) && typeof bounds[0] === 'number' && typeof bounds[1] === 'number')
        return [bounds[0], bounds[1]];
    throw new Error(`key ${key} has no integer range`);
}
