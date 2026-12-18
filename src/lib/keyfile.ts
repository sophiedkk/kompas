/** The groups of a key file, each a map from key to raw value. */
export type KeyFile = ReadonlyMap<string, ReadonlyMap<string, string>>;

// NOTE: g_key_file_is_key_name in glib/gkeyfile.c (GLib 2.90.2): a non-empty name without
// `=`, `[` or `]`, then an optional locale such as `[de_DE.UTF-8@euro]`.
const KEY_NAME = /^[^=[\]]+(\[[\p{L}\p{N}_.@-]*\])?$/u;

// NOTE: g_key_file_parse_line and g_key_file_add_group in glib/gkeyfile.c (GLib 2.90.2): `#`
// and blank lines are comments, spaces around `=` are dropped, and a repeated group or key
// merges into the first, the last value winning.
/** Reads a key file as GLib does, or returns null when GLib would refuse to load it. */
export function parseKeyFile(text: string): KeyFile | null {
    const groups = new Map<string, Map<string, string>>();
    let current: Map<string, string> | null = null;
    for (const rawLine of text.split('\n')) {
        const line = rawLine.replace(/\r$/, '').trimStart();
        if (line === '' || line.startsWith('#')) continue;
        if (line.startsWith('[')) {
            const group = /^\[([^[\]]+)\]\s*$/.exec(line)?.[1];
            if (group === undefined) return null;
            current = groups.get(group) ?? new Map<string, string>();
            groups.set(group, current);
            continue;
        }
        const equals = line.indexOf('=');
        const key = equals === -1 ? '' : line.slice(0, equals).trimEnd();
        if (current === null || !KEY_NAME.test(key)) return null;
        current.set(key, line.slice(equals + 1).trimStart());
    }
    return groups;
}

const ESCAPES: Readonly<Record<string, string>> = {
    s: ' ',
    n: '\n',
    t: '\t',
    r: '\r',
    '\\': '\\',
};

/** The value of a string key with its escapes resolved, or null when GLib's get_string fails. */
export function readString(file: KeyFile, group: string, key: string): string | null {
    const raw = file.get(group)?.get(key);
    if (raw === undefined) return null;
    let value = '';
    for (let i = 0; i < raw.length; i++) {
        const char = raw.charAt(i);
        if (char !== '\\') {
            value += char;
            continue;
        }
        const escaped = ESCAPES[raw.charAt(i + 1)];
        if (escaped === undefined) return null;
        value += escaped;
        i++;
    }
    return value;
}

// NOTE: g_key_file_parse_value_as_boolean in glib/gkeyfile.c (GLib 2.90.2) accepts
// `true` and `1`, `false` and `0`, with trailing spaces, and fails on anything else.
/** The value of a boolean key, or null when the key is missing or not a boolean. */
export function readBoolean(file: KeyFile, group: string, key: string): boolean | null {
    const value = file.get(group)?.get(key)?.trimEnd();
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return null;
}
