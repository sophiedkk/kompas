import { recordsPick, type RunnableAction } from '../lib/actions.js';
import { type Alias, matchAlias } from '../lib/aliases.js';
import { contained } from '../lib/contain.js';
import { type EmptyList, resolveIds } from '../lib/empty-state.js';
import { foldQuery, type History } from '../lib/history.js';
import { error } from '../lib/log.js';
import { type Arranged, arrange, list } from '../lib/merge.js';
import { MAX_TILES } from '../lib/preview.js';
import { showsNoResults } from '../lib/search-status.js';
import {
    NO_ANSWER,
    NOTHING_FOUND,
    type ActionContext,
    type AliasHost,
    type Answer,
    type Engine,
    type PlacedResult,
    type ResultCard,
    type ResultItem,
    type SearchResults,
    type Source,
} from '../result.js';

/** Where a pick is recorded, and the history that ranks the next search. */
export interface PickRecorder {
    readonly history: History;
    record(query: string, id: string): void;
    forget(id: string): void;
}

/** What a `CombinedSource` merges. */
export interface CombinedSources {
    /** The sources in the order that settles ties between their results (section 6.4). */
    readonly sources: readonly Source[];
    readonly picks: PickRecorder;
    /** The ids the empty state lists (section 5.7), read on each search of an empty query. */
    readonly emptyState: () => EmptyList;
    /** Where aliases come from; a list without it has none (section 10.10). */
    readonly aliases?: AliasHost;
}

/** A resolved result, with the source that placed it. */
interface Resolved extends PlacedResult {
    readonly source: number;
}

// The empty state's cards stand in the order of their sources, as a search's do
// (docs/architecture.md section 5.10); apps and commands keep the recent order.
function cardOrder({ at, source }: Resolved): number {
    return at.kind === 'card' ? source : 0;
}

/**
 * The query engine (docs/architecture.md section 6.4): it opens and closes a list of sources
 * with the popup, merges their answers by the place each result asks for, ranks them by the
 * pick history and hands the list to the popup. It names no source and no kind of result.
 */
export class CombinedSource implements Engine {
    readonly #sources: readonly Source[];
    readonly #picks: PickRecorder;
    readonly #emptyState: () => EmptyList;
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
    // The most apps and commands listed for a query: one row of icons (section 5.12).
    #limit = MAX_TILES;
    #update: ((results: SearchResults) => void) | null = null;
    #answers: Answer[] = [];
    // The near matches of each source asked for them, until the query or its answer changes.
    #near = new Map<number, readonly PlacedResult[]>();
    // The empty state's results while it shows, else null.
    #fixed: Resolved[] | null = null;
    // Each result is wrapped once per search, so the popup finds an unchanged row by identity.
    #wrapped = new Map<ResultItem, ResultItem>();

    constructor(parts: CombinedSources) {
        this.#sources = parts.sources;
        this.#picks = parts.picks;
        this.#emptyState = parts.emptyState;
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
        return this.#resolveId(id)?.item ?? null;
    }

    setRowLimit(limit: number): SearchResults | null {
        if (limit === this.#limit) return null;
        this.#limit = limit;
        return this.#query === null ? null : this.#compose(this.#query);
    }

    // NOTE: docs/architecture.md section 8.5: the answers stay as they are, so no source
    // searches; the empty state reads its ids again, because the picks are what it lists.
    forget(id: string): SearchResults | null {
        const query = this.#query;
        if (!this.#open || query === null) return null;
        this.#picks.forget(id);
        if (this.#fixed !== null) this.#fixed = this.#resolveEmptyState();
        return this.#compose(query);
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
        this.#near.clear();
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
        return searched === true ? this.#ask(index) : NO_ANSWER;
    }

    #ask(index: number): Answer {
        return this.#call(index, 'answer', () => this.#at(index).answer(), NO_ANSWER) ?? NO_ANSWER;
    }

    #changed(generation: number, index: number): void {
        const query = this.#query;
        if (!this.#isCurrent(generation) || query === null || this.#busy.has(index)) return;
        this.#answers[index] = this.#ask(index);
        this.#near.delete(index);
        // NOTE: docs/architecture.md section 6.4: while the empty state shows, the ids it
        // lists resolve again, so a recent command shows its new state.
        if (this.#fixed !== null)
            this.#fixed = this.#resolve(this.#fixed.map(({ item }) => item.id));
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

    #resolveEmptyState(): Resolved[] {
        const { ids, limit } = contained(
            'empty state',
            () => this.#emptyState(),
            { ids: [], limit: 0 },
            error,
        );
        return this.#resolve(ids, limit);
    }

    #resolve(ids: readonly string[], limit = Infinity): Resolved[] {
        const found = resolveIds(ids, (id) => this.#resolveId(id), limit);
        // Array.prototype.sort is stable (ECMAScript 2019), so equal cards keep their order.
        return found.sort((a, b) => cardOrder(a) - cardOrder(b));
    }

    #resolveId(id: string): Resolved | null {
        for (const [index, source] of this.#sources.entries()) {
            const placed = this.#call(index, 'resolve', () => source.resolve(id), null);
            if (placed !== undefined && placed !== null) return { ...placed, source: index };
        }
        return null;
    }

    // The result that `query` is the alias of, badged with that alias, or null.
    #aliased(query: string): PlacedResult | null {
        const match = matchAlias(query, this.#aliases);
        if (match === null) return null;
        const found = this.#resolveId(match.id);
        if (found === null) return null;
        const { item, at } = found;
        // A result with a badge of its own keeps it.
        if (item.badge !== null) return { item, at };
        const known = this.#badged.get(item);
        if (known !== undefined) return { item: known, at };
        const badged: ResultItem = { ...item, badge: { text: match.alias, active: false } };
        this.#badged.set(item, badged);
        return { item: badged, at };
    }

    // The answers to merge. In the empty state its picks stand in for every app and command.
    #placed(aliased: PlacedResult | null): (readonly PlacedResult[])[] {
        const answers = this.#answers.map(({ results }) =>
            results.filter(({ item }) => item.id !== aliased?.item.id),
        );
        if (this.#fixed === null) return answers;
        const others = answers.map((results) => results.filter(({ at }) => at.kind !== 'row'));
        return [this.#fixed, ...others];
    }

    #compose(query: string): SearchResults {
        const now = Date.now();
        const history = this.#picks.history;
        // NOTE: docs/architecture.md section 10.10: the aliased result goes above every other
        // one, an answer included, and leaves its normal place before the list is cut.
        const aliased = this.#aliased(query);
        const progress = this.#progress();
        const arranged = this.#arrange(query, aliased, progress);
        // NOTE: docs/architecture.md section 8.4: a pick from the empty state is recorded under
        // the empty prefix, which moves it up the recent picks and applies to no typed query.
        const recorded = this.#fixed === null ? query : '';
        const parts = list(arranged, {
            limit: this.#limit,
            score: (item) => history.score(query, item.id, now),
            ranked: this.#fixed === null,
            aliased,
        }).map((part) => ({
            ...part,
            // NOTE: docs/architecture.md section 8.5: offered where an entry applies to the
            // typed query, which in the empty state is every entry.
            items: part.items.map((item) =>
                this.#recording(recorded, item, history.score(query, item.id, now) > 0),
            ),
        }));
        const items = parts.flatMap((part) => part.items);
        const matched = items.length - arranged.last.length;
        const selectable = matched - arranged.waiting.length;
        const searches = new Map(this.#answers.flatMap((answer) => [...(answer.searches ?? [])]));
        const more = new Map(this.#answers.flatMap((answer) => [...(answer.more ?? [])]));
        return { items, parts, matched, selectable, progress, searches, more };
    }

    #progress(): SearchResults['progress'] {
        return {
            starting: this.#answers.some((answer) => answer.progress.starting),
            outcomes: this.#answers.flatMap((answer) => answer.progress.outcomes),
        };
    }

    // NOTE: docs/architecture.md section 6.7: near matches stand where "No results" would, so
    // only a settled search that found nothing asks for them, and the web search row is no find.
    #arrange(
        query: string,
        aliased: PlacedResult | null,
        progress: SearchResults['progress'],
    ): Arranged<ResultItem, ResultCard> {
        const answers = this.#placed(aliased);
        const arranged = arrange(answers);
        const { first, row, cards, offered, waiting } = arranged;
        const parts = [first, row, cards, offered, waiting];
        const found = aliased !== null || parts.some((part) => part.length > 0);
        if (found || !showsNoResults(query, 0, progress)) return arranged;
        return arrange([...answers, ...this.#sources.map((_, index) => this.#nearOf(index))]);
    }

    #nearOf(index: number): readonly PlacedResult[] {
        const known = this.#near.get(index);
        if (known !== undefined) return known;
        const near = this.#call(index, 'near', () => this.#at(index).near?.() ?? [], []) ?? [];
        this.#near.set(index, near);
        return near;
    }

    // Wraps activate so a pick is recorded under the query that listed the result, runs Set
    // Alias and Set Hotkey, which no source does, and adds Forget Picks when `forgettable`.
    #recording(query: string, item: ResultItem, forgettable: boolean): ResultItem {
        const known = this.#wrapped.get(item);
        // A result that gains or loses the action is another object, so its row is made anew.
        if (known?.actions.includes('forget-picks') === forgettable) return known;
        const picks = this.#picks;
        const aliases = this.#aliasHost;
        const wrapper: ResultItem = {
            ...item,
            actions: forgettable ? [...item.actions, 'forget-picks'] : item.actions,
            activate(action: RunnableAction, context: ActionContext): void {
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
