import type { CommandAction, CommandState } from './actions.js';

/** The `org.gnome.desktop.interface` key that dark style reads and writes. */
export const COLOR_SCHEME_KEY = 'color-scheme';

// NOTE: _toggleMode in js/ui/status/darkMode.js (tag 51.2) writes 'prefer-dark' to turn dark style
// on and 'default' to turn it off, and the toggle is on when the key is 'prefer-dark'. The key
// also takes 'prefer-light', which counts as off.
/** The value of `color-scheme` that `action` writes. */
export function colorSchemeFor(action: CommandAction): 'prefer-dark' | 'default' {
    switch (action) {
        case 'turn-on':
            return 'prefer-dark';
        case 'turn-off':
            return 'default';
    }
}

/** The state of dark style for a value of `color-scheme`. */
export function stateOfColorScheme(value: string): CommandState {
    return value === 'prefer-dark' ? 'on' : 'off';
}

/** The part of a `Gio.Settings` that dark style writes through. */
export interface ColorSchemeStore {
    isWritable(key: string): boolean;
    setString(key: string, value: string): boolean;
}

/**
 * Writes the value `action` asks for. Returns false when the key cannot be written, which is
 * the case when an administrator locks it (`g_settings_is_writable`, GLib 2.90.2). The write
 * sets the value whatever the key holds now, so it never turns a state around.
 */
export function writeColorScheme(store: ColorSchemeStore, action: CommandAction): boolean {
    if (!store.isWritable(COLOR_SCHEME_KEY)) return false;
    return store.setString(COLOR_SCHEME_KEY, colorSchemeFor(action));
}
