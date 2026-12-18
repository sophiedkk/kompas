import { contained } from '../lib/contain.js';
import { logLine } from '../lib/log.js';
import { placeWindows } from '../lib/windows.js';
import type { ResultItem, ResultSource } from '../popup.js';
import type { AppSource } from './apps.js';
import type { ProviderSource } from './providers.js';
import type { WindowSource } from './windows.js';

// TODO(#12): read the limit from the max-results setting.
const MAX_RESULTS = 8;

function report(message: string): void {
    console.error(logLine(message));
}

/**
 * Apps with each matching window placed next to its app, then one group per search
 * provider (docs/architecture.md section 8.1).
 */
export class CombinedSource implements ResultSource {
    readonly #apps: AppSource;
    readonly #windows: WindowSource;
    readonly #providers: ProviderSource;

    constructor(apps: AppSource, windows: WindowSource, providers: ProviderSource) {
        this.#apps = apps;
        this.#windows = windows;
        this.#providers = providers;
    }

    search(query: string, update: (items: readonly ResultItem[]) => void): readonly ResultItem[] {
        // NOTE: docs/architecture.md section 4.7: a source that throws is logged by name and
        // adds no results, so the other sources still fill the list.
        const apps = contained(
            'apps search',
            () => this.#apps.search(query, MAX_RESULTS),
            [],
            report,
        );
        const windows = contained(
            'windows search',
            () => this.#windows.search(query, MAX_RESULTS),
            [],
            report,
        );
        const local = placeWindows(apps, windows, MAX_RESULTS);
        const groups = contained(
            'providers search',
            () =>
                this.#providers.search(query, (late) => {
                    update([...local, ...late]);
                }),
            [],
            report,
        );
        return [...local, ...groups];
    }

    stop(): void {
        this.#providers.stop();
    }
}
