import type { History } from '../lib/history.js';
import { promote } from '../lib/history.js';
import { placeWindows } from '../lib/windows.js';
import type { ActivationMode, ResultItem, ResultSource } from '../popup.js';
import type { AppSource } from './apps.js';
import type { ProviderSource } from './providers.js';
import type { WindowSource } from './windows.js';

// TODO(#12): read the limit from the max-results setting.
const MAX_RESULTS = 8;

/** Where a pick is recorded, and the history that ranks the next search. */
export interface PickRecorder {
    readonly history: History;
    record(query: string, id: string): void;
}

// NOTE: docs/architecture.md section 8.1: apps and windows are one group, and each provider
// one more; a provider id is "provider:<desktop id>:<own id>" (section 6.3).
function groupOf(item: ResultItem): string {
    switch (item.kind) {
        case 'app':
        case 'window':
            return 'local';
        case 'provider':
            return item.id.slice(0, item.id.indexOf(':', 'provider:'.length));
    }
}

/**
 * Apps with each matching window placed next to its app, then one group per search
 * provider, each group promoted by the pick history (docs/architecture.md section 8.1).
 */
export class CombinedSource implements ResultSource {
    readonly #apps: AppSource;
    readonly #windows: WindowSource;
    readonly #providers: ProviderSource;
    readonly #picks: PickRecorder;

    constructor(
        apps: AppSource,
        windows: WindowSource,
        providers: ProviderSource,
        picks: PickRecorder,
    ) {
        this.#apps = apps;
        this.#windows = windows;
        this.#providers = providers;
        this.#picks = picks;
    }

    search(query: string, update: (items: readonly ResultItem[]) => void): readonly ResultItem[] {
        // NOTE: docs/architecture.md section 8.1: history promotes before the cut, so a
        // picked result can rise from beyond the last row. Our own design.
        const apps = this.#apps.search(query, Infinity);
        const windows = this.#windows.search(query, Infinity);
        const local = this.#rank(query, placeWindows(apps, windows, Infinity)).slice(
            0,
            MAX_RESULTS,
        );
        const groups = this.#providers.search(query, (late) => {
            update([...local, ...this.#rank(query, late)]);
        });
        return [...local, ...this.#rank(query, groups)];
    }

    stop(): void {
        this.#providers.stop();
    }

    #rank(query: string, items: readonly ResultItem[]): ResultItem[] {
        const now = Date.now();
        const history = this.#picks.history;
        return promote(items, groupOf, (item) => history.score(query, item.id, now)).map((item) =>
            this.#recording(query, item),
        );
    }

    // Wraps activate so a pick is recorded under the query that listed the result.
    #recording(query: string, item: ResultItem): ResultItem {
        const picks = this.#picks;
        return {
            ...item,
            activate(mode: ActivationMode): void {
                picks.record(query, item.id);
                item.activate(mode);
            },
        };
    }
}
