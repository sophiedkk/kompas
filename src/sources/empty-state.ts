import Gio from 'gi://Gio';

import { EMPTY_STATE_KEY, parseEmptyState, recentItems, resolveIds } from '../lib/empty-state.js';
import type { History } from '../lib/history.js';
import type { ResultItem } from '../result.js';
import type { AppSource } from './apps.js';
import type { WindowSource } from './windows.js';

// NOTE: reload() in js/ui/appFavorites.js (tag 51.2) reads the dash's apps from this key of
// global.settings, which is org.gnome.shell; that module is internal, so Kompas reads the key.
const SHELL_SCHEMA = 'org.gnome.shell';
const FAVOURITES_KEY = 'favorite-apps';

/**
 * What the popup lists before you type (docs/architecture.md section 5.7). Both settings are
 * read on each call, so a change applies the next time the popup opens.
 */
export class EmptyStateSource {
    readonly #settings: Gio.Settings;
    readonly #apps: AppSource;
    readonly #windows: WindowSource;
    readonly #picks: { readonly history: History };
    #shell: Gio.Settings | null = new Gio.Settings({ schema_id: SHELL_SCHEMA });

    constructor(
        settings: Gio.Settings,
        apps: AppSource,
        windows: WindowSource,
        picks: { readonly history: History },
    ) {
        this.#settings = settings;
        this.#apps = apps;
        this.#windows = windows;
        this.#picks = picks;
    }

    items(): readonly ResultItem[] {
        const state = parseEmptyState(this.#settings.get_string(EMPTY_STATE_KEY));
        switch (state) {
            case 'recent': {
                const windows = this.#windows.open();
                return recentItems(
                    this.#picks.history.recent(),
                    (id) => windows.get(id) ?? this.#apps.itemFor(id),
                );
            }
            case 'nothing':
                return [];
            case 'favourites':
                // NOTE: reload() in js/ui/appFavorites.js (tag 51.2) looks each id up with
                // lookup_app and drops the ones that return null; itemFor does the same.
                return resolveIds(this.#shell?.get_strv(FAVOURITES_KEY) ?? [], (id) =>
                    this.#apps.itemFor(id),
                );
        }
    }

    destroy(): void {
        this.#shell = null;
    }
}
