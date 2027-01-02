import Gio from 'gi://Gio';

import { EMPTY_STATE_KEY, type EmptyList, emptyList, parseEmptyState } from './lib/empty-state.js';
import type { History } from './lib/history.js';
import { releaseSettings } from './release-settings.js';

// NOTE: reload() in js/ui/appFavorites.js (tag 51.2) reads the dash's apps from this key of
// global.settings, which is org.gnome.shell; that module is internal, so Kompas reads the key.
const SHELL_SCHEMA = 'org.gnome.shell';
const FAVOURITES_KEY = 'favorite-apps';

/**
 * Which ids the popup lists before you type (docs/architecture.md section 5.7). The engine
 * resolves them through the sources. Both settings are read on each call, so a change applies
 * the next time the popup opens.
 */
export class EmptyStateList {
    readonly #settings: Gio.Settings;
    readonly #picks: { readonly history: History };
    readonly #shell = new Gio.Settings({ schema_id: SHELL_SCHEMA });

    constructor(settings: Gio.Settings, picks: { readonly history: History }) {
        this.#settings = settings;
        this.#picks = picks;
    }

    // NOTE: reload() in js/ui/appFavorites.js (tag 51.2) looks each id up with lookup_app and
    // drops the ones that return null; the apps source's resolve() does the same.
    list(): EmptyList {
        return emptyList(
            parseEmptyState(this.#settings.get_string(EMPTY_STATE_KEY)),
            () => this.#picks.history.recent(),
            () => this.#shell.get_strv(FAVOURITES_KEY),
        );
    }

    destroy(): void {
        releaseSettings(this.#shell);
    }
}
