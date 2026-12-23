import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { splitKeywords } from '../lib/commands.js';
import type { CommandModule } from './command.js';

const ENGLISH_NAME = 'Kompas Preferences';
const ICON_NAME = 'preferences-system-symbolic';
const ENGLISH_KEYWORDS = 'settings;preferences;';

/** Opens Kompas's preferences window (docs/architecture.md section 10.2). */
export class Preferences implements CommandModule {
    readonly id = 'preferences';
    readonly name = _('Kompas Preferences');
    readonly englishName = ENGLISH_NAME;
    readonly keywords = [
        ...splitKeywords(_('settings;preferences;')),
        ...splitKeywords(ENGLISH_KEYWORDS),
    ];
    readonly icon = new Gio.ThemedIcon({ name: ICON_NAME });
    readonly texts = null;
    readonly #openPreferences: () => void;

    constructor(openPreferences: () => void) {
        this.#openPreferences = openPreferences;
    }

    state(): 'none' {
        return 'none';
    }

    open(): void {
        // Without a state there is nothing to follow.
    }

    close(): void {
        // Nothing was connected.
    }

    // NOTE: openExtensionPrefs in js/ui/extensionSystem.js (tag 51.2) logs a failed D-Bus call
    // itself and openPreferences() returns nothing, so no failure reaches Kompas but a throw.
    run(): void {
        this.#openPreferences();
    }

    destroy(): void {
        // The module holds no resource.
    }
}
