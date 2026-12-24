import { type ActionId, recordsPick } from '../lib/actions.js';
import { type Alias, matchAlias } from '../lib/aliases.js';
import { contained } from '../lib/contain.js';
import { type EmptyList, resolveIds } from '../lib/empty-state.js';
import { foldQuery, type History } from '../lib/history.js';
import { error } from '../lib/log.js';
import { arrange, list } from '../lib/merge.js';
import { SETTLED } from '../lib/search-status.js';
import {
    type ActionContext,
    type AliasHost,
    type Answer,
    type Engine,
    NOTHING_FOUND,
    type ResultItem,
    type SearchResults,
    type Source,
} from '../result.js';

/** Where a pick is recorded, and the history that ranks the next search. */
export interface PickRecorder {
    readonly history: History;
    record(query: string, id: string): void;
}

/** What a `CombinedSource` merges. `maxResults` returns the max-results setting, read on each search (section 9.1). */
export interface CombinedSources {
    /** The sources in the order that settles ties between their results (section 6.4). */
    readonly sources: readonly Source[];
    readonly picks: PickRecorder;
    /** The ids the empty state lists (section 5.7), read on each search of an empty query. */
    readonly emptyState: () => EmptyList;
    readonly maxResults: () => number;
    /** Where aliases come from; a list without it has none (section 10.10). */
    readonly aliases?: AliasHost;
}

const NOTHING: Answer = { results: [], progress: SETTLED };

/**
 * The query engine (docs/architecture.md section 6.4): it opens and closes a list of sources
 * with the popup, merges their answers by the place each result asks for, ranks them by the
 * pick history and hands the list to the popup. It names no source and no kind of result.
 */
export class CombinedSource implements Engine {
    readonly #sources: readonly Source[];
    readonly #picks: PickRecorder;
    readonly #emptyState: () => EmptyList;
    readonly #maxResults: () => number;
    readonly #aliasHost: AliasHost | undefined;
    // The aliases as read on this opening.
    #aliases: readonly Alias[] = [];
    // The copy with the alias as its badge, so an unchanged result keeps its row (section 6.4).
    #badged = new WeakMap<ResultItem, ResultItem>();
    // Each opening gets its own number, so a `changed` from an earlier one does nothing.
    #generation = 0;
    #open = false;
    readonly #opened = new Set<number>();
    // The sources inside a call: their `changed` is not passed on, because the engine reads `answer()` next.
    readonly #busy = new Set<number>();
    // Null until the first search of the opening: before it there is no query to answer.
    #query: string | null = null;
    #limit = 0;
    #update: ((results: SearchResults) => void) | null = null;
    #answers: Answer[] = [];
    // The empty state's results while it shows, else null.
    #fixed: ResultItem[] | null = null;
    // Each result is wrapped once per search, so the popup finds an unchanged row by identity.
    #wrapped = new Map<ResultItem, ResultItem>();

    constructor(parts: CombinedSources) {
        this.#sources = parts.sources;
        this.#picks = parts.picks;
        this.#emptyState = parts.emptyState;
        this.#maxResults = parts.maxResults;
        this.#aliasHost = parts.aliases;
    }

    open(): void {
        if (this.#open) return;
        this.#open = true;
        const generation = ++this.#generation;
        this.#forget();
        this.#badged = new WeakMap();
        const host = this.#aliasHost;
        this.#aliases = contained('aliases', () => host?.read() ?? [], [], error);
        // NOTE: docs/architecture.md section 4.4: closing can run at any step of opening, so
        // the mark is checked before each source opens, and one that opens late is closed.
        for (const [index, source] of this.#sources.entries()) {
            if (!this.#isCurrent(generation)) return;
            this.#opened.add(index);
            this.#call(index, 'open', () => {
                source.open(() => {
                    this.#changed(generation, index);
                });
            });
        }
    }

    search(query: string, update: (results: SearchResults) => void): SearchResults {
        if (!this.#open) return NOTHING_FOUND;
        const generation = this.#generation;
        this.#forget();
        this.#query = query;
        this.#update = update;
        this.#limit = this.#maxResults();
        this.#fixed = foldQuery(query) === '' ? this.#resolveEmptyState() : null;
        const answers: Answer[] = [];
        for (const index of this.#sources.keys()) {
            answers.push(this.#searchSource(index, query));
            if (!this.#isCurrent(generation)) return NOTHING_FOUND;
        }
        this.#answers = answers;
        return this.#compose(query);
    }

    resolve(id: string): ResultItem | null {
        return this.#resolveId(id);
    }

    close(): void {
        if (!this.#open) return;
        // NOTE: docs/architecture.md section 6.4: the mark goes first, so a call that runs
        // while the sources close finds the engine closed.
        this.#open = false;
        const opened = [...this.#opened];
        this.#opened.clear();
        this.#forget();
        for (const index of opened) {
            this.#call(index, 'close', () => {
                this.#at(index).close();
            });
        }
    }

    #at(index: number): Source {
        const source = this.#sources[index];
        if (source === undefined) throw new RangeError('no such source');
        return source;
    }

    #isCurrent(generation: number): boolean {
        return this.#open && this.#generation === generation;
    }

    #forget(): void {
        this.#query = null;
        this.#update = null;
        this.#answers = [];
        this.#fixed = null;
        this.#wrapped = new Map();
    }

    // Runs one call of a source: contained, so a throw is logged by the source's name, and
    // marked, so a `changed` that the call makes is not passed on.
    #call<T>(index: number, what: string, run: () => T, fallback?: T): T | undefined {
        const label = `${this.#at(index).name} ${what}`;
        const nested = this.#busy.has(index);
        this.#busy.add(index);
        try {
            return contained<T | undefined>(label, run, fallback, error);
        } finally {
            if (!nested) this.#busy.delete(index);
        }
    }

    #searchSource(index: number, query: string): Answer {
        const searched = this.#call(
            index,
            'search',
            () => {
                this.#at(index).search(query);
                return true;
            },
            false,
        );
        return searched === true ? this.#ask(index) : NOTHING;
    }

    #ask(index: number): Answer {
        return this.#call(index, 'answer', () => this.#at(index).answer(), NOTHING) ?? NOTHING;
    }

    #changed(generation: number, index: number): void {
        const query = this.#query;
        if (!this.#isCurrent(generation) || query === null || this.#busy.has(index)) return;
        this.#answers[index] = this.#ask(index);
        // NOTE: docs/architecture.md section 6.4: while the empty state shows, the ids it
        // lists resolve again, so a recent command shows its new state.
        if (this.#fixed !== null) this.#fixed = this.#resolve(this.#fixed.map(({ id }) => id));
        const update = this.#update;
        if (update === null) return;
        const results = this.#compose(query);
        contained(
            'results update',
            () => {
                update(results);
            },
            undefined,
            error,
        );
    }

    #resolveEmptyState(): ResultItem[] {
        const { ids, limit } = contained(
            'empty state',
            () => this.#emptyState(),
            { ids: [], limit: 0 },
            error,
        );
        return this.#resolve(ids, limit);
    }

    #resolve(ids: readonly string[], limit = Infinity): ResultItem[] {
        return resolveIds(ids, (id) => this.#resolveId(id), limit);
    }

    #resolveId(id: string): ResultItem | null {
        for (const [index, source] of this.#sources.entries()) {
            const item = this.#call(index, 'resolve', () => source.resolve(id), null);
            if (item !== undefined && item !== null) return item;
        }
        return null;
    }

    // The result that `query` is the alias of, badged with that alias, or null.
    #aliased(query: string): ResultItem | null {
        const match = matchAlias(query, this.#aliases);
        if (match === null) return null;
        const item = this.#resolveId(match.id);
        // A result with a badge of its own keeps it.
        if (item?.badge !== null) return item;
        const known = this.#badged.get(item);
        if (known !== undefined) return known;
        const badged: ResultItem = { ...item, badge: { text: match.alias, active: false } };
        this.#badged.set(item, badged);
        return badged;
    }

    #compose(query: string): SearchResults {
        const now = Date.now();
        const history = this.#picks.history;
        // NOTE: docs/architecture.md section 10.10: the aliased result goes above every other
        // one, an answer included, and leaves its normal place before the list is cut.
        const aliased = this.#aliased(query);
        const arranged = arrange(
            this.#answers.map(({ results }) =>
                results.filter(({ item }) => item.id !== aliased?.id),
            ),
        );
        // NOTE: docs/architecture.md section 8.4: a pick from the empty state is recorded under
        // the empty prefix, which moves it up the recent picks and applies to no typed query.
        const recorded = this.#fixed === null ? query : '';
        const listed = list(arranged, {
            limit: this.#limit,
            score: (item) => history.score(query, item.id, now),
            ...(this.#fixed === null ? {} : { fixed: this.#fixed }),
        });
        const items = (aliased === null ? listed : [aliased, ...listed]).map((item) =>
            this.#recording(recorded, item),
        );
        const matched = items.length - arranged.last.length;
        return { items, matched, progress: this.#progress() };
    }

    #progress(): SearchResults['progress'] {
        return {
            starting: this.#answers.some((answer) => answer.progress.starting),
            outcomes: this.#answers.flatMap((answer) => answer.progress.outcomes),
        };
    }

    // Wraps activate so a pick is recorded under the query that listed the result, and runs
    // Set Alias and Set Hotkey, which no source does.
    #recording(query: string, item: ResultItem): ResultItem {
        const known = this.#wrapped.get(item);
        if (known !== undefined) return known;
        const picks = this.#picks;
        const aliases = this.#aliasHost;
        const wrapper: ResultItem = {
            ...item,
            activate(action: ActionId, context: ActionContext): void {
                if (action === 'set-alias') {
                    aliases?.setAlias(item);
                    return;
                }
                if (action === 'set-hotkey') {
                    aliases?.setHotkey(item);
                    return;
                }
                if (recordsPick(action)) picks.record(query, item.id);
                item.activate(action, context);
            },
        };
        this.#wrapped.set(item, wrapper);
        return wrapper;
    }
}
