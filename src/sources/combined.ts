import { type ActionId, recordsPick } from '../lib/actions.js';
import { contained } from '../lib/contain.js';
import type { History } from '../lib/history.js';
import { foldQuery, promote } from '../lib/history.js';
import { logLine } from '../lib/log.js';
import { SETTLED } from '../lib/search-status.js';
import { placeWindows } from '../lib/windows.js';
import type { ActionContext, ResultItem, ResultSource, SearchResults } from '../popup.js';
import type { AppSource } from './apps.js';
import type { EmptyStateSource } from './empty-state.js';
import type { ProviderResults, ProviderSource } from './providers.js';
import type { WindowSource } from './windows.js';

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

function report(message: string): void {
    console.error(logLine(message));
}

/** What a `CombinedSource` searches. `maxResults` returns the max-results setting, read on each search (section 9.1). */
export interface CombinedSources {
    readonly apps: AppSource;
    readonly windows: WindowSource;
    readonly providers: ProviderSource;
    readonly picks: PickRecorder;
    readonly emptyState: EmptyStateSource;
    readonly maxResults: () => number;
}

/**
 * Apps with each matching window placed next to its app, then one group per search
 * provider, each group promoted by the pick history (docs/architecture.md section 8.1).
 * Before you type, the empty state instead (section 5.7).
 */
export class CombinedSource implements ResultSource {
    readonly #apps: AppSource;
    readonly #windows: WindowSource;
    readonly #providers: ProviderSource;
    readonly #picks: PickRecorder;
    readonly #emptyState: EmptyStateSource;
    readonly #maxResults: () => number;

    constructor(sources: CombinedSources) {
        this.#apps = sources.apps;
        this.#windows = sources.windows;
        this.#providers = sources.providers;
        this.#picks = sources.picks;
        this.#emptyState = sources.emptyState;
        this.#maxResults = sources.maxResults;
    }

    search(query: string, update: (results: SearchResults) => void): SearchResults {
        const local = foldQuery(query) === '' ? this.#empty() : this.#searchLocal(query);
        const combine = ({ groups, progress }: ProviderResults): SearchResults => ({
            items: [...local, ...this.#rank(query, groups)],
            progress,
        });
        // The providers are asked for an empty query too: that cancels a query for older terms.
        // NOTE: docs/architecture.md section 8.1: a provider search that throws counts as
        // settled, so it cannot hold the "No results" label back.
        return combine(
            contained(
                'providers search',
                () =>
                    this.#providers.search(query, (late) => {
                        update(combine(late));
                    }),
                { groups: [], progress: SETTLED },
                report,
            ),
        );
    }

    stop(): void {
        this.#providers.stop();
    }

    // NOTE: docs/architecture.md section 8.4: a pick from the empty state is recorded under
    // the empty prefix, which moves it up the recent picks and applies to no typed query.
    #empty(): ResultItem[] {
        return contained('empty state', () => this.#emptyState.items(), [], report).map((item) =>
            this.#recording('', item),
        );
    }

    #searchLocal(query: string): ResultItem[] {
        // NOTE: docs/architecture.md section 4.7: a source that throws is logged by name and
        // adds no results, so the other sources still fill the list. Section 8.1: history
        // promotes before the cut, so a picked result can rise from beyond the last row.
        const apps = contained('apps search', () => this.#apps.search(query, Infinity), [], report);
        const windows = contained(
            'windows search',
            () => this.#windows.search(query, Infinity),
            [],
            report,
        );
        return this.#rank(query, placeWindows(apps, windows, Infinity)).slice(
            0,
            this.#maxResults(),
        );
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
            activate(action: ActionId, context: ActionContext): void {
                if (recordsPick(action)) picks.record(query, item.id);
                item.activate(action, context);
            },
        };
    }
}
