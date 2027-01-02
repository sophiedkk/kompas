import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    type Mock,
    type MockInstance,
    vi,
} from 'vitest';

import type { ActionId } from '../src/lib/actions.js';
import type { Alias } from '../src/lib/aliases.js';
import { foldQuery, History } from '../src/lib/history.js';
import { Tier } from '../src/lib/match.js';
import { SETTLED } from '../src/lib/search-status.js';
import type { ProviderProgress } from '../src/lib/search-status.js';
import type {
    ActionContext,
    Answer,
    CardSearch,
    PlacedResult,
    ResultCard,
    ResultItem,
    ResultPosition,
    SearchResults,
    Source,
} from '../src/result.js';
import { CombinedSource } from '../src/sources/combined.js';

interface ProviderResults {
    readonly groups: readonly ResultItem[];
    readonly progress: ProviderProgress;
}

interface Activation {
    readonly id: string;
    readonly action: ActionId;
}

const CONTEXT: ActionContext = { pasteBack: () => undefined };
const PENDING: ProviderProgress = { starting: false, outcomes: ['pending'] };
const ANSWERED: ProviderProgress = { starting: false, outcomes: ['answered'] };

function app(id: string, activations: Activation[] = []): ResultItem {
    return result(id, 'app', activations);
}

function windowOf(id: string, activations: Activation[] = []): ResultItem {
    return result(id, 'window', activations);
}

// The card each fake provider result stands in.
const providerCards = new WeakMap<ResultItem, ResultCard>();

function providerItem(id: string, cardId: string, activations: Activation[] = []): ResultItem {
    const made = result(id, 'provider', activations);
    providerCards.set(made, {
        id: cardId,
        heading: { name: `Invented ${cardId}`, gicon: null },
    });
    return made;
}

function result(id: string, kind: ResultItem['kind'], activations: Activation[]): ResultItem {
    return {
        id,
        kind,
        name: id,
        highlights: [],
        description: null,
        badge: null,
        gicon: null,
        actions: [],
        activate(action: ActionId): void {
            activations.push({ id, action });
        },
    };
}

function ids(results: SearchResults): string[] {
    return results.items.map((item) => item.id);
}

interface Parts {
    apps?: (query: string) => ResultItem[];
    windows?: (query: string) => ResultItem[];
    providers?: (query: string, listener: (results: ProviderResults) => void) => ProviderResults;
    emptyState?: () => readonly ResultItem[];
    rowLimit?: number;
}

interface Wiring {
    readonly source: CombinedSource;
    readonly history: History;
    /** Every `[query, id]` the picks recorder received, in order. */
    readonly recorded: [string, string][];
    readonly appSearch: Mock<(query: string) => ResultItem[]>;
    readonly windowSearch: Mock<(query: string) => ResultItem[]>;
    readonly providerSearch: Mock<
        (query: string, listener: (results: ProviderResults) => void) => ProviderResults
    >;
    readonly providerStop: Mock<() => void>;
}

const IN_ROW: ResultPosition = { kind: 'row', tier: Tier.NamePrefix };
const WINDOWS: ResultCard = { id: 'windows', heading: { name: 'Windows', gicon: null } };

function answerOf(results: PlacedResult[], progress = SETTLED): Answer {
    return { results, progress };
}

/** The one place that wires a `CombinedSource` to fake sources, opened as the popup opens it. */
function build(parts: Parts = {}): Wiring {
    const history = new History();
    const recorded: [string, string][] = [];
    const appSearch = vi.fn(parts.apps ?? (() => []));
    const windowSearch = vi.fn(parts.windows ?? (() => []));
    const none: ProviderResults = { groups: [], progress: SETTLED };
    const providerSearch = vi.fn(parts.providers ?? (() => none));
    const providerStop = vi.fn();
    const emptyItems = parts.emptyState ?? (() => []);
    // NOTE: like the real apps and windows sources, these fakes answer an empty query with
    // nothing and never run their search, so the engine passes every query to every source.
    // No specification governs this: our own design.
    let apps: ResultItem[] = [];
    const appSource: Source = {
        name: 'apps',
        open: () => undefined,
        search(query) {
            apps = foldQuery(query) === '' ? [] : appSearch(query);
        },
        answer: () => answerOf(apps.map((item) => ({ item, at: IN_ROW }))),
        resolve: (id) => {
            const found = emptyItems().find((item) => item.id === id);
            return found === undefined ? null : { item: found, at: IN_ROW };
        },
        close: () => undefined,
    };
    let windows: ResultItem[] = [];
    const windowSource: Source = {
        name: 'windows',
        open: () => undefined,
        search(query) {
            windows = foldQuery(query) === '' ? [] : windowSearch(query);
        },
        answer: () =>
            answerOf(windows.map((item) => ({ item, at: { kind: 'card', card: WINDOWS } }))),
        resolve: () => null,
        close: () => undefined,
    };
    let changed: () => void = () => undefined;
    let current: ProviderResults = none;
    const providerSource: Source = {
        name: 'providers',
        open(given) {
            changed = given;
        },
        search(query) {
            current = providerSearch(query, (late) => {
                current = late;
                changed();
            });
        },
        answer: () =>
            answerOf(
                current.groups.flatMap((item) => {
                    const card = providerCards.get(item);
                    return card === undefined ? [] : [{ item, at: { kind: 'card', card } }];
                }),
                current.progress,
            ),
        resolve: () => null,
        close: providerStop,
    };
    const source = new CombinedSource({
        sources: [appSource, windowSource, providerSource],
        picks: {
            history,
            record(query: string, id: string): void {
                recorded.push([query, id]);
            },
            forget(id: string): void {
                history.forget(id);
            },
        },
        emptyState: () => ({ ids: emptyItems().map((item) => item.id), limit: Infinity }),
    });
    source.setRowLimit(parts.rowLimit ?? 100);
    source.open();
    return { source, history, recorded, appSearch, windowSearch, providerSearch, providerStop };
}

function search(wiring: Wiring, query: string): SearchResults {
    return wiring.source.search(query, () => undefined);
}

function pick(history: History, query: string, id: string, times = 1): void {
    for (let i = 0; i < times; i++) history.record(query, id, Date.now());
}

function activate(
    results: SearchResults,
    id: string,
    action: Exclude<ActionId, 'forget-picks'>,
): void {
    const item = results.items.find((candidate) => candidate.id === id);
    if (item === undefined) throw new Error(`no result ${id}`);
    item.activate(action, CONTEXT);
}

let errors: MockInstance<typeof console.error>;

beforeEach(() => {
    errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('CombinedSource order', () => {
    it('lists the windows in their card below the apps', () => {
        const wiring = build({
            apps: () => [app('alpha.desktop'), app('beta.desktop')],
            windows: () => [windowOf('win-beta')],
        });
        expect(ids(search(wiring, 'a'))).toEqual(['alpha.desktop', 'beta.desktop', 'win-beta']);
    });

    it('keeps the windows of their source in its order', () => {
        const wiring = build({
            apps: () => [app('alpha.desktop'), app('beta.desktop')],
            windows: () => [windowOf('win-stray'), windowOf('win-none')],
        });
        expect(ids(search(wiring, 'a'))).toEqual([
            'alpha.desktop',
            'beta.desktop',
            'win-stray',
            'win-none',
        ]);
    });

    it('lists the provider groups after the apps and windows, in the order given', () => {
        const wiring = build({
            apps: () => [app('alpha.desktop')],
            windows: () => [windowOf('win-alpha')],
            providers: () => ({
                groups: [providerItem('one', 'g1'), providerItem('two', 'g2')],
                progress: SETTLED,
            }),
        });
        expect(ids(search(wiring, 'a'))).toEqual(['alpha.desktop', 'win-alpha', 'one', 'two']);
    });

    it('asks the providers for the typed query', () => {
        const wiring = build();
        search(wiring, 'Tea');
        expect(wiring.providerSearch.mock.calls[0]?.[0]).toBe('Tea');
    });

    it('asks the apps and the windows for the typed query', () => {
        const wiring = build();
        search(wiring, 'Tea');
        expect([
            wiring.appSearch.mock.calls[0]?.[0],
            wiring.windowSearch.mock.calls[0]?.[0],
        ]).toEqual(['Tea', 'Tea']);
    });
});

describe('CombinedSource promotion', () => {
    it('raises a picked app above its neighbours', () => {
        const wiring = build({ apps: () => [app('a1'), app('a2'), app('a3')] });
        pick(wiring.history, 'a', 'a3');
        expect(ids(search(wiring, 'a'))).toEqual(['a3', 'a1', 'a2']);
    });

    it('orders two picked apps by score', () => {
        const wiring = build({ apps: () => [app('a1'), app('a2'), app('a3')] });
        pick(wiring.history, 'a', 'a2');
        pick(wiring.history, 'a', 'a3', 2);
        expect(ids(search(wiring, 'a'))).toEqual(['a3', 'a2', 'a1']);
    });

    it('scores a pick by the prefix of the query that recorded it', () => {
        const wiring = build({ apps: () => [app('a1'), app('a2')] });
        pick(wiring.history, 'tea', 'a2');
        expect(ids(search(wiring, 'co'))).toEqual(['a1', 'a2']);
    });

    it('promotes before the cut, so a pick from beyond the last row rises into it', () => {
        const wiring = build({
            apps: () => [app('a1'), app('a2'), app('a3'), app('a4')],
            rowLimit: 2,
        });
        pick(wiring.history, 'a', 'a4');
        expect(ids(search(wiring, 'a'))).toEqual(['a4', 'a1']);
    });

    it('cuts the apps to the row limit, and no card', () => {
        const wiring = build({
            apps: () => [app('a1'), app('a2'), app('a3')],
            windows: () => [windowOf('w1'), windowOf('w2')],
            rowLimit: 2,
        });
        expect(ids(search(wiring, 'a'))).toEqual(['a1', 'a2', 'w1', 'w2']);
    });

    it('promotes a picked window inside its card, not above the apps', () => {
        const wiring = build({
            apps: () => [app('a1')],
            windows: () => [windowOf('w1'), windowOf('w2')],
        });
        pick(wiring.history, 'a', 'w2', 3);
        expect(ids(search(wiring, 'a'))).toEqual(['a1', 'w2', 'w1']);
    });

    it('cuts the listed query anew when the row limit changes, without searching', () => {
        const wiring = build({ apps: () => [app('a1'), app('a2'), app('a3')] });
        search(wiring, 'a');
        const cut = wiring.source.setRowLimit(1);
        expect(cut === null ? null : ids(cut)).toEqual(['a1']);
        const grown = wiring.source.setRowLimit(3);
        expect(grown === null ? null : ids(grown)).toEqual(['a1', 'a2', 'a3']);
        expect(wiring.appSearch).toHaveBeenCalledTimes(1);
    });

    it('keeps each result object through a new cut, so its row stays', () => {
        const wiring = build({ apps: () => [app('a1'), app('a2')] });
        const before = search(wiring, 'a').items[0];
        expect(wiring.source.setRowLimit(1)?.items[0]).toBe(before);
    });

    it('returns nothing for a row limit that did not change', () => {
        const wiring = build({ rowLimit: 4 });
        search(wiring, 'a');
        expect(wiring.source.setRowLimit(4)).toBeNull();
    });

    it('returns nothing for a new row limit while no query is listed', () => {
        const wiring = build({ apps: () => [app('a1'), app('a2')] });
        expect(wiring.source.setRowLimit(1)).toBeNull();
        expect(ids(search(wiring, 'a'))).toEqual(['a1']);
    });

    it('cuts to one row of six before any limit is set', () => {
        const apps: Source = {
            name: 'apps',
            open: () => undefined,
            search: () => undefined,
            answer: () =>
                answerOf(
                    ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'].map((id) => ({
                        item: app(id),
                        at: IN_ROW,
                    })),
                ),
            resolve: () => null,
            close: () => undefined,
        };
        const source = new CombinedSource({
            sources: [apps],
            picks: { history: new History(), record: () => undefined, forget: () => undefined },
            emptyState: () => ({ ids: [], limit: 0 }),
        });
        source.open();
        expect(source.search('a', () => undefined).items).toHaveLength(6);
    });

    it('does not cut the provider groups to the row limit', () => {
        const wiring = build({
            apps: () => [app('a1'), app('a2')],
            providers: () => ({
                groups: [
                    providerItem('p1', 'g1'),
                    providerItem('p2', 'g1'),
                    providerItem('p3', 'g2'),
                ],
                progress: SETTLED,
            }),
            rowLimit: 1,
        });
        expect(ids(search(wiring, 'a'))).toEqual(['a1', 'p1', 'p2', 'p3']);
    });

    it('promotes inside a provider group', () => {
        const wiring = build({
            providers: () => ({
                groups: [providerItem('p1', 'g1'), providerItem('p2', 'g1')],
                progress: SETTLED,
            }),
        });
        pick(wiring.history, 'a', 'p2');
        expect(ids(search(wiring, 'a'))).toEqual(['p2', 'p1']);
    });

    it('does not move a picked provider result across its group', () => {
        const wiring = build({
            apps: () => [app('a1')],
            providers: () => ({
                groups: [providerItem('p1', 'g1'), providerItem('p2', 'g2')],
                progress: SETTLED,
            }),
        });
        pick(wiring.history, 'a', 'p2');
        expect(ids(search(wiring, 'a'))).toEqual(['a1', 'p1', 'p2']);
    });

    it('does not move a picked app into the provider groups', () => {
        const wiring = build({
            apps: () => [app('a1'), app('a2')],
            providers: () => ({ groups: [providerItem('p1', 'g1')], progress: SETTLED }),
        });
        pick(wiring.history, 'a', 'a2', 3);
        pick(wiring.history, 'a', 'p1');
        expect(ids(search(wiring, 'a'))).toEqual(['a2', 'a1', 'p1']);
    });
});

describe('CombinedSource late provider results', () => {
    function lateWiring(parts: Parts = {}): {
        wiring: Wiring;
        late: (results: ProviderResults) => void;
        updates: SearchResults[];
        first: SearchResults;
    } {
        let listener: (results: ProviderResults) => void = () => undefined;
        const wiring = build({
            ...parts,
            providers: (_query, given) => {
                listener = given;
                return { groups: [], progress: PENDING };
            },
        });
        const updates: SearchResults[] = [];
        const first = wiring.source.search('a', (results) => {
            updates.push(results);
        });
        return {
            wiring,
            late: (results) => {
                listener(results);
            },
            updates,
            first,
        };
    }

    it('returns the local results and the pending progress at once', () => {
        const { first } = lateWiring({ apps: () => [app('a1')] });
        expect([ids(first), first.progress]).toEqual([['a1'], PENDING]);
    });

    it('sends the full list, local results first, when a group arrives', () => {
        const { late, updates } = lateWiring({ apps: () => [app('a1')] });
        late({ groups: [providerItem('p1', 'g1')], progress: ANSWERED });
        expect(updates.map(ids)).toEqual([['a1', 'p1']]);
    });

    it('sends the progress of the update', () => {
        const { late, updates } = lateWiring();
        late({ groups: [], progress: ANSWERED });
        expect(updates[0]?.progress).toEqual(ANSWERED);
    });

    it('promotes the late groups by the history', () => {
        const { late, updates, wiring } = lateWiring();
        pick(wiring.history, 'a', 'p2');
        late({ groups: [providerItem('p1', 'g1'), providerItem('p2', 'g1')], progress: ANSWERED });
        expect(updates.map(ids)).toEqual([['p2', 'p1']]);
    });

    it('does not search the apps and windows again', () => {
        const { late, wiring } = lateWiring();
        late({ groups: [], progress: ANSWERED });
        expect([wiring.appSearch.mock.calls.length, wiring.windowSearch.mock.calls.length]).toEqual(
            [1, 1],
        );
    });

    it('records a pick from a late group under the query of the search', () => {
        const { late, updates, wiring } = lateWiring();
        late({ groups: [providerItem('p1', 'g1')], progress: ANSWERED });
        const update = updates[0];
        if (update === undefined) throw new Error('no update');
        activate(update, 'p1', 'open');
        expect(wiring.recorded).toEqual([['a', 'p1']]);
    });
});

describe('CombinedSource empty state', () => {
    it('lists the empty-state items for an empty query', () => {
        const wiring = build({ emptyState: () => [app('fav1'), app('fav2')] });
        expect(ids(search(wiring, ''))).toEqual(['fav1', 'fav2']);
    });

    it('treats a query of spaces as empty', () => {
        const wiring = build({ emptyState: () => [app('fav1')] });
        expect(ids(search(wiring, '   '))).toEqual(['fav1']);
    });

    it('does not search the apps or the windows for an empty query', () => {
        const wiring = build({ apps: () => [app('a1')] });
        search(wiring, '');
        expect([wiring.appSearch.mock.calls.length, wiring.windowSearch.mock.calls.length]).toEqual(
            [0, 0],
        );
    });

    it('does not list the empty-state items for a typed query', () => {
        const wiring = build({ emptyState: () => [app('fav1')] });
        expect(ids(search(wiring, 'a'))).toEqual([]);
    });

    it('does not cut the empty-state items to the row limit', () => {
        const wiring = build({
            emptyState: () => [app('fav1'), app('fav2'), app('fav3')],
            rowLimit: 1,
        });
        expect(ids(search(wiring, ''))).toEqual(['fav1', 'fav2', 'fav3']);
    });

    it('asks the providers for the empty query', () => {
        const wiring = build();
        search(wiring, '');
        expect(wiring.providerSearch.mock.calls[0]?.[0]).toBe('');
    });

    it('lists the groups of the providers after the empty-state items', () => {
        const wiring = build({
            emptyState: () => [app('fav1')],
            providers: () => ({ groups: [providerItem('p1', 'g1')], progress: SETTLED }),
        });
        expect(ids(search(wiring, ''))).toEqual(['fav1', 'p1']);
    });

    it('keeps the order of the empty-state items', () => {
        const wiring = build({ emptyState: () => [app('fav2'), app('fav1')] });
        pick(wiring.history, '', 'fav1', 3);
        expect(ids(search(wiring, ''))).toEqual(['fav2', 'fav1']);
    });

    it('records a pick from the empty state under the empty prefix', () => {
        const wiring = build({ emptyState: () => [app('fav1')] });
        activate(search(wiring, ''), 'fav1', 'open');
        expect(wiring.recorded).toEqual([['', 'fav1']]);
    });

    it('records a pick from a query of spaces under the empty prefix', () => {
        const wiring = build({ emptyState: () => [app('fav1')] });
        activate(search(wiring, '  '), 'fav1', 'open');
        expect(wiring.recorded).toEqual([['', 'fav1']]);
    });
});

describe('CombinedSource picks', () => {
    it('records an app pick under the query that listed it', () => {
        const wiring = build({ apps: () => [app('a1')] });
        activate(search(wiring, 'Tea'), 'a1', 'open');
        expect(wiring.recorded).toEqual([['Tea', 'a1']]);
    });

    it('records a window pick under the query that listed it', () => {
        const wiring = build({ windows: () => [windowOf('w1')] });
        activate(search(wiring, 'tea'), 'w1', 'switch');
        expect(wiring.recorded).toEqual([['tea', 'w1']]);
    });

    it('records a provider pick under the query that listed it', () => {
        const wiring = build({
            providers: () => ({ groups: [providerItem('p1', 'g1')], progress: SETTLED }),
        });
        activate(search(wiring, 'tea'), 'p1', 'open');
        expect(wiring.recorded).toEqual([['tea', 'p1']]);
    });

    it('records under the query of the search that listed the result, not the latest one', () => {
        const wiring = build({ apps: () => [app('a1')] });
        const older = search(wiring, 'te');
        search(wiring, 'tea');
        activate(older, 'a1', 'open');
        expect(wiring.recorded).toEqual([['te', 'a1']]);
    });

    it('records New Window', () => {
        const wiring = build({ apps: () => [app('a1')] });
        activate(search(wiring, 'a'), 'a1', 'new-window');
        expect(wiring.recorded).toEqual([['a', 'a1']]);
    });

    it('does not record Quit', () => {
        const wiring = build({ apps: () => [app('a1')] });
        activate(search(wiring, 'a'), 'a1', 'quit');
        expect(wiring.recorded).toEqual([]);
    });

    it('does not record Close', () => {
        const wiring = build({ windows: () => [windowOf('w1')] });
        activate(search(wiring, 'a'), 'w1', 'close');
        expect(wiring.recorded).toEqual([]);
    });

    it('runs the action of the item it wraps, also for Quit', () => {
        const activations: Activation[] = [];
        const wiring = build({ apps: () => [app('a1', activations)] });
        activate(search(wiring, 'a'), 'a1', 'quit');
        expect(activations).toEqual([{ id: 'a1', action: 'quit' }]);
    });

    it('passes the action context on to the item', () => {
        const contexts: ActionContext[] = [];
        const item: ResultItem = {
            ...app('a1'),
            activate: (_action, context) => {
                contexts.push(context);
            },
        };
        const wiring = build({ apps: () => [item] });
        activate(search(wiring, 'a'), 'a1', 'open');
        expect(contexts).toEqual([CONTEXT]);
    });

    it('keeps the fields of the item it wraps', () => {
        const wiring = build({ apps: () => [app('a1')] });
        expect(search(wiring, 'a').items[0]).toMatchObject({ id: 'a1', kind: 'app', name: 'a1' });
    });
});

describe('CombinedSource failing sources', () => {
    function boom(): never {
        throw new TypeError('invented failure');
    }

    function logged(): string[] {
        return errors.mock.calls.map((call) => String(call[0]));
    }

    it('lists the windows and providers when the apps search throws', () => {
        const wiring = build({
            apps: boom,
            windows: () => [windowOf('w1')],
            providers: () => ({ groups: [providerItem('p1', 'g1')], progress: SETTLED }),
        });
        expect(ids(search(wiring, 'a'))).toEqual(['w1', 'p1']);
    });

    it('logs the apps search by name when it throws', () => {
        const wiring = build({ apps: boom });
        search(wiring, 'a');
        expect(logged()).toEqual([
            expect.stringContaining('[Kompas] apps search failed: TypeError'),
        ]);
    });

    it('lists the apps and providers when the windows search throws', () => {
        const wiring = build({
            apps: () => [app('a1')],
            windows: boom,
            providers: () => ({ groups: [providerItem('p1', 'g1')], progress: SETTLED }),
        });
        expect(ids(search(wiring, 'a'))).toEqual(['a1', 'p1']);
    });

    it('logs the windows search by name when it throws', () => {
        const wiring = build({ windows: boom });
        search(wiring, 'a');
        expect(logged()).toEqual([
            expect.stringContaining('[Kompas] windows search failed: TypeError'),
        ]);
    });

    it('lists the apps and windows when the providers search throws', () => {
        const wiring = build({
            apps: () => [app('a1')],
            windows: () => [windowOf('w1')],
            providers: boom,
        });
        expect(ids(search(wiring, 'a'))).toEqual(['a1', 'w1']);
    });

    it('reports settled progress when the providers search throws', () => {
        const wiring = build({ providers: boom });
        expect(search(wiring, 'a').progress).toEqual(SETTLED);
    });

    it('logs the providers search by name when it throws', () => {
        const wiring = build({ providers: boom });
        search(wiring, 'a');
        expect(logged()).toEqual([
            expect.stringContaining('[Kompas] providers search failed: TypeError'),
        ]);
    });

    it('lists the provider groups when the empty state throws', () => {
        const wiring = build({
            emptyState: boom,
            providers: () => ({ groups: [providerItem('p1', 'g1')], progress: SETTLED }),
        });
        expect(ids(search(wiring, ''))).toEqual(['p1']);
    });

    it('logs the empty state by name when it throws', () => {
        const wiring = build({ emptyState: boom });
        search(wiring, '');
        expect(logged()).toEqual([
            expect.stringContaining('[Kompas] empty state failed: TypeError'),
        ]);
    });

    it('leaves the typed text out of the log', () => {
        const wiring = build({
            apps: () => {
                throw new TypeError('typed kompas query');
            },
        });
        search(wiring, 'typed kompas query');
        expect(logged().join('\n')).not.toContain('typed kompas query');
    });
});

describe('CombinedSource stop', () => {
    it('stops the providers', () => {
        const wiring = build();
        wiring.source.close();
        expect(wiring.providerStop).toHaveBeenCalledTimes(1);
    });
});

interface AliasWiring {
    readonly source: CombinedSource;
    readonly recorded: [string, string][];
    readonly asked: string[];
    /** The source's results, which a test can swap before the next search. */
    readonly items: Map<string, ResultItem>;
    readonly read: Mock<() => readonly Alias[]>;
    changed(): void;
}

/** A `CombinedSource` over one source that lists `listed` and resolves `items`. */
function buildAliased(
    aliases: readonly Alias[],
    listed: readonly string[],
    extra: Source[] = [],
): AliasWiring {
    const recorded: [string, string][] = [];
    const asked: string[] = [];
    const items = new Map(['one', 'two', 'three'].map((id) => [id, app(id)]));
    const read = vi.fn(() => aliases);
    let changed: () => void = () => undefined;
    const apps: Source = {
        name: 'apps',
        open(given) {
            changed = given;
        },
        search: () => undefined,
        answer: () =>
            answerOf(
                listed.map((id) => ({
                    item: items.get(id) ?? app(id),
                    at: IN_ROW,
                })),
            ),
        resolve: (id) => {
            const found = items.get(id);
            return found === undefined ? null : { item: found, at: IN_ROW };
        },
        close: () => undefined,
    };
    const source = new CombinedSource({
        sources: [apps, ...extra],
        picks: {
            history: new History(),
            record(query: string, id: string): void {
                recorded.push([query, id]);
            },
            forget: () => undefined,
        },
        emptyState: () => ({ ids: [], limit: 0 }),
        aliases: {
            read,
            setAlias: ({ id, name }) => {
                asked.push(`${id} ${name}`);
            },
            setHotkey: ({ id, name }) => {
                asked.push(`hotkey ${id} ${name}`);
            },
        },
    });
    source.open();
    return {
        source,
        recorded,
        asked,
        items,
        read,
        changed: () => {
            changed();
        },
    };
}

function aliasFor(word: string, id: string): Alias {
    return { alias: word, id, name: `Invented ${id}` };
}

function query(wiring: AliasWiring, typed: string): SearchResults {
    return wiring.source.search(typed, () => undefined);
}

describe('CombinedSource aliases', () => {
    it('lists the aliased result first, badged with its alias, and counts it', () => {
        const wiring = buildAliased([aliasFor('zz', 'three')], ['one', 'two']);
        const results = query(wiring, 'zz');
        expect(ids(results)).toEqual(['three', 'one', 'two']);
        expect(results.items[0]?.badge).toEqual({ text: 'zz', active: false });
        expect(results.matched).toBe(3);
    });

    it('takes the aliased result out of its place before the cut', () => {
        const wiring = buildAliased([aliasFor('zz', 'one')], ['two', 'one', 'three']);
        expect(ids(query(wiring, 'zz'))).toEqual(['one', 'two', 'three']);
    });

    it('keeps an aliased app first in a row cut to one tile', () => {
        const wiring = buildAliased([aliasFor('zz', 'three')], ['one', 'two']);
        wiring.source.setRowLimit(1);
        const results = query(wiring, 'zz');
        expect(results.parts.map((part) => [part.kind, part.items.length])).toEqual([['row', 1]]);
        expect(ids(results)).toEqual(['three']);
    });

    const answering: Source = {
        name: 'answer',
        open: () => undefined,
        search: () => undefined,
        answer: () => answerOf([{ item: app('answer'), at: { kind: 'first' } }]),
        resolve: () => null,
        close: () => undefined,
    };

    // Section 5.10: the apps go above the answer when the first of them was found by its alias.
    it('lists an aliased app, and the apps, above a result that asks to be first', () => {
        const wiring = buildAliased([aliasFor('zz', 'three')], ['one'], [answering]);
        const results = query(wiring, 'zz');
        expect(ids(results)).toEqual(['three', 'one', 'answer']);
        expect(results.parts.map((part) => part.key)).toEqual(['row', 'first']);
    });

    it('lists the answer above the apps when no app was found by its alias', () => {
        const wiring = buildAliased([], ['one'], [answering]);
        expect(ids(query(wiring, 'zz'))).toEqual(['answer', 'one']);
    });

    it('lists an aliased card result on top, above the answer, and out of its card', () => {
        const card: ResultCard = { id: 'links', heading: { name: 'Links', gicon: null } };
        const found = [app('link'), app('other-link')];
        const links: Source = {
            name: 'links',
            open: () => undefined,
            search: () => undefined,
            answer: () => answerOf(found.map((item) => ({ item, at: { kind: 'card', card } }))),
            resolve: (id) => {
                const item = found.find((candidate) => candidate.id === id);
                return item === undefined ? null : { item, at: { kind: 'card', card } };
            },
            close: () => undefined,
        };
        const wiring = buildAliased([aliasFor('zz', 'link')], ['one'], [links, answering]);
        const results = query(wiring, 'zz');
        expect(ids(results)).toEqual(['link', 'answer', 'one', 'other-link']);
        expect(results.parts.map((part) => part.key)).toEqual(['first', 'row', 'card:links']);
    });

    it('matches the whole query without case and accents', () => {
        const wiring = buildAliased([aliasFor('été', 'three')], ['one']);
        expect(ids(query(wiring, ' ETE '))).toEqual(['three', 'one']);
        expect(ids(query(wiring, 'et'))).toEqual(['one']);
    });

    it('keeps a badge the result has of its own', () => {
        const wiring = buildAliased([aliasFor('zz', 'one')], []);
        wiring.items.set('one', { ...app('one'), badge: { text: 'On', active: true } });
        expect(query(wiring, 'zz').items[0]?.badge).toEqual({ text: 'On', active: true });
    });

    it('keeps the same item while the source returns the same object', () => {
        const wiring = buildAliased([aliasFor('zz', 'three')], ['one']);
        const updates: SearchResults[] = [];
        const first = wiring.source.search('zz', (next) => updates.push(next));
        wiring.changed();
        expect(updates[0]?.items[0]).toBe(first.items[0]);
        wiring.items.set('three', app('three'));
        wiring.changed();
        expect(updates[1]?.items[0]).not.toBe(first.items[0]);
        expect(updates[1]?.items[0]?.badge?.text).toBe('zz');
    });

    it('adds nothing for an id that resolves to nothing', () => {
        const wiring = buildAliased([aliasFor('zz', 'gone')], ['one']);
        const results = query(wiring, 'zz');
        expect(ids(results)).toEqual(['one']);
        expect(results.matched).toBe(1);
    });

    it('records a pick of the aliased result under the query', () => {
        const wiring = buildAliased([aliasFor('zz', 'three')], []);
        activate(query(wiring, 'zz'), 'three', 'open');
        expect(wiring.recorded).toEqual([['zz', 'three']]);
    });

    it('asks for the alias on Set Alias, which no source runs and no pick records', () => {
        const wiring = buildAliased([], ['one']);
        const run: ActionId[] = [];
        wiring.items.set('one', {
            ...app('one'),
            activate: (action) => {
                run.push(action);
            },
        });
        activate(query(wiring, 'o'), 'one', 'set-alias');
        expect(wiring.asked).toEqual(['one one']);
        expect(run).toEqual([]);
        expect(wiring.recorded).toEqual([]);
    });

    it('asks for the hotkey on Set Hotkey, which no source runs and no pick records', () => {
        const wiring = buildAliased([], ['one']);
        const run: ActionId[] = [];
        wiring.items.set('one', {
            ...app('one'),
            activate: (action) => {
                run.push(action);
            },
        });
        activate(query(wiring, 'o'), 'one', 'set-hotkey');
        expect(wiring.asked).toEqual(['hotkey one one']);
        expect(run).toEqual([]);
        expect(wiring.recorded).toEqual([]);
    });

    it('reads the aliases once per opening', () => {
        const wiring = buildAliased([], []);
        query(wiring, 'a');
        query(wiring, 'ab');
        wiring.source.close();
        wiring.source.open();
        expect(wiring.read).toHaveBeenCalledTimes(2);
    });

    it('lists the results without aliases when reading them throws', () => {
        const wiring = buildAliased([], ['one']);
        wiring.source.close();
        wiring.read.mockImplementation(() => {
            throw new TypeError('invented failure');
        });
        wiring.source.open();
        expect(ids(query(wiring, 'zz'))).toEqual(['one']);
        expect(errors).toHaveBeenCalled();
    });

    it('resolves an id while the popup is closed', () => {
        const wiring = buildAliased([], []);
        wiring.source.close();
        expect(wiring.source.resolve('two')).toBe(wiring.items.get('two'));
        expect(wiring.source.resolve('gone')).toBeNull();
    });
});

describe('CombinedSource card searches', () => {
    it('hands on what the headings of the cards open and count', () => {
        const found: CardSearch = { terms: ['invented'], launch: () => undefined };
        const plain: Source = {
            name: 'plain',
            open: () => undefined,
            search: () => undefined,
            answer: () => answerOf([]),
            resolve: () => null,
            close: () => undefined,
        };
        const searching: Source = {
            ...plain,
            name: 'searching',
            answer: () => ({
                ...answerOf([]),
                searches: new Map([['invented-card', found]]),
                more: new Map([['invented-card', 3]]),
            }),
        };
        const source = new CombinedSource({
            sources: [plain, searching],
            picks: { history: new History(), record: () => undefined, forget: () => undefined },
            emptyState: () => ({ ids: [], limit: 0 }),
        });
        source.open();
        const results = source.search('invented', () => undefined);
        expect([...results.searches]).toEqual([['invented-card', found]]);
        expect([...results.more]).toEqual([['invented-card', 3]]);
    });
});
