import { foldQuery } from './history.js';

/** Where one provider stands for the current query (docs/architecture.md section 8.1). */
export type ProviderOutcome = 'pending' | 'answered' | 'failed';

/** The provider side of a search, for the query the popup shows. */
export interface ProviderProgress {
    /** True from a new query until its delay ends and the providers are asked (section 6.3). */
    readonly starting: boolean;
    /** One outcome per provider asked for the query. */
    readonly outcomes: readonly ProviderOutcome[];
}

/** No provider is pending: the progress of an empty query, or before any search. */
export const SETTLED: ProviderProgress = { starting: false, outcomes: [] };

/** True while a provider asked for the query, or about to be asked, has not answered. */
export function searching(progress: ProviderProgress): boolean {
    return progress.starting || progress.outcomes.some((outcome) => outcome === 'pending');
}

// NOTE: _updateSearchProgress in js/ui/search.js (tag 51.2) shows "No results" when no
// provider display has a result and no search is in progress; a failed provider counts as done.
/**
 * True when the popup shows its "No results" label: a query that does not fold to nothing
 * (section 5.7) listed no result, and every provider asked for it has answered or failed.
 */
export function showsNoResults(
    query: string,
    resultCount: number,
    progress: ProviderProgress,
): boolean {
    return foldQuery(query) !== '' && resultCount === 0 && !searching(progress);
}

/**
 * What a screen reader heard of the status line once it shows `line`, null while it is hidden.
 * The line hides while the providers of each new query are searched, which is not its end
 * (docs/architecture.md section 8.1).
 */
export function heardLine(
    heard: string | null,
    line: string | null,
    progress: ProviderProgress,
): string | null {
    if (line !== null) return line;
    return searching(progress) ? heard : null;
}
