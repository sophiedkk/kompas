import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { History } from '../src/lib/history.js';
import { Tier } from '../src/lib/match.js';
import { SETTLED } from '../src/lib/search-status.js';
import type {
    ActionContext,
    Answer,
    PlacedResult,
    ResultItem,
    ResultPosition,
    SearchResults,
    Source,
} from '../src/result.js';
import { CombinedSource } from '../src/sources/combined.js';

type Call = 'open' | 'search' | 'answer' | 'near' | 'resolve' | 'close';

const CONTEXT: ActionContext = { pasteBack: () => undefined };

function inCard(id: string): ResultPosition {
    return { kind: 'card', card: { id, heading: null } };
}

const IN_CARD = inCard('g');
const IN_ROW: ResultPosition = { kind: 'row', tier: Tier.NamePrefix };

function item(id: string): ResultItem {
    return {
        id,
        kind: 'app',
        name: id,
        highlights: [],
        description: null,
        badge: null,
        gicon: null,
        actions: [],
        activate: () => undefined,
    };
}

function at(position: ResultPosition, id: string, made = item(id)): PlacedResult {
    return { item: made, at: position };
}

function byMatch(id: string, tier: Tier = Tier.NamePrefix): PlacedResult {
    return at({ kind: 'row', tier }, id);
}

/** A source that records its calls and answers what a test sets. */
class Fake implements Source {
    results: PlacedResult[] = [];
    progress = SETTLED;
    resolvable = new Map<string, ResultItem>();
    // Where the results this fake resolves stand.
    home: ResultPosition = IN_ROW;
    // A fake throws in each call named here.
    throws = new Set<Call>();
    // A fake runs this inside the call named by the key, as a source that calls `changed` in it.
    inside = new Map<Call, () => void>();
    readonly calls: string[] = [];
    changed: () => void = () => undefined;
    readonly name: string;

    constructor(name: string) {
        this.name = name;
    }

    count(call: Call): number {
        return this.calls.filter((made) => made === call).length;
    }

    enter(call: Call): void {
        this.calls.push(call);
        this.inside.get(call)?.();
        if (this.throws.has(call)) throw new TypeError(`invented failure in ${call}`);
    }

    open(changed: () => void): void {
        this.changed = changed;
        this.enter('open');
    }

    search(): void {
        this.enter('search');
    }

    answer(): Answer {
        this.enter('answer');
        return { results: this.results, progress: this.progress };
    }

    resolve(id: string): PlacedResult | null {
        this.enter('resolve');
        const found = this.resolvable.get(id);
        return found === undefined ? null : { item: found, at: this.home };
    }

    close(): void {
        this.enter('close');
    }
}

/** A source with near matches, as apps and commands have (section 6.7). */
class Nearby extends Fake {
    nearby: PlacedResult[] = [];

    near(): PlacedResult[] {
        this.enter('near');
        return this.nearby;
    }
}

interface Wiring {
    readonly engine: CombinedSource;
    readonly history: History;
    readonly recorded: [string, string][];
    readonly updates: SearchResults[];
    readonly update: (results: SearchResults) => void;
    setEmptyIds: (ids: string[], limit?: number) => void;
}

function wire(sources: readonly Source[], rowLimit = 100): Wiring {
    const history = new History();
    const recorded: [string, string][] = [];
    const updates: SearchResults[] = [];
    let empty: { ids: readonly string[]; limit: number } = { ids: [], limit: Infinity };
    const engine = new CombinedSource({
        sources,
        picks: {
            history,
            record(query: string, id: string): void {
                recorded.push([query, id]);
            },
            forget(id: string): void {
                history.forget(id);
            },
        },
        emptyState: () => empty,
    });
    engine.setRowLimit(rowLimit);
    return {
        engine,
        history,
        recorded,
        updates,
        update: (results) => {
            updates.push(results);
        },
        setEmptyIds: (ids, limit = Infinity) => {
            empty = { ids, limit };
        },
    };
}

function ids(results: SearchResults): string[] {
    return results.items.map((listed) => listed.id);
}

let errors: MockInstance<typeof console.error>;

beforeEach(() => {
    errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
    vi.restoreAllMocks();
});

function logged(): string[] {
    return errors.mock.calls.map((call) => String(call[0]));
}

describe('engine opening', () => {
    it('opens every source in the order of the list, before the first search', () => {
        const order: string[] = [];
        const a = new Fake('a');
        const b = new Fake('b');
        a.inside.set('open', () => order.push('a'));
        b.inside.set('open', () => order.push('b'));
        const { engine, update } = wire([a, b]);
        engine.open();
        engine.search('q', update);
        expect([order, a.calls, b.calls]).toEqual([
            ['a', 'b'],
            ['open', 'search', 'answer'],
            ['open', 'search', 'answer'],
        ]);
    });

    it('does not open twice while open', () => {
        const a = new Fake('a');
        const { engine } = wire([a]);
        engine.open();
        engine.open();
        expect(a.count('open')).toBe(1);
    });

    it('lists nothing and asks no source when a search comes before open', () => {
        const a = new Fake('a');
        a.results = [byMatch('a1')];
        const { engine, update } = wire([a]);
        expect([ids(engine.search('q', update)), a.calls]).toEqual([[], []]);
    });

    it('opens the next source after one whose open throws, and logs it by name', () => {
        const a = new Fake('apps');
        const b = new Fake('windows');
        a.throws.add('open');
        const { engine } = wire([a, b]);
        engine.open();
        expect([b.count('open'), logged()]).toEqual([
            1,
            [expect.stringContaining('[Kompas] apps open failed: TypeError')],
        ]);
    });

    it('still searches and closes a source whose open threw', () => {
        const a = new Fake('apps');
        a.throws.add('open');
        const { engine, update } = wire([a]);
        engine.open();
        engine.search('q', update);
        engine.close();
        expect([a.count('search'), a.count('close')]).toEqual([1, 1]);
    });

    it('stops opening when a source closes the engine in its open', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        const { engine } = wire([a, b]);
        a.inside.set('open', () => {
            engine.close();
        });
        engine.open();
        expect([a.count('open'), b.count('open')]).toEqual([1, 0]);
    });

    it('closes the source whose open closed the engine, and no other', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        const { engine } = wire([a, b]);
        a.inside.set('open', () => {
            engine.close();
        });
        engine.open();
        expect([a.count('close'), b.count('close')]).toEqual([1, 0]);
    });

    it('does not go on opening for an opening that a second one replaced', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        const { engine } = wire([a, b]);
        let again = true;
        a.inside.set('open', () => {
            if (!again) return;
            again = false;
            engine.close();
            engine.open();
        });
        engine.open();
        expect(b.count('open')).toBe(1);
    });
});

describe('engine closing', () => {
    it('closes each opened source once', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        const { engine } = wire([a, b]);
        engine.open();
        engine.close();
        expect([a.count('close'), b.count('close')]).toEqual([1, 1]);
    });

    it('does nothing the second time', () => {
        const a = new Fake('a');
        const { engine } = wire([a]);
        engine.open();
        engine.close();
        engine.close();
        expect(a.count('close')).toBe(1);
    });

    it('does nothing without an open', () => {
        const a = new Fake('a');
        const { engine } = wire([a]);
        engine.close();
        expect(a.calls).toEqual([]);
    });

    it('closes the next sources after one whose close throws, and logs it by name', () => {
        const a = new Fake('apps');
        const b = new Fake('windows');
        a.throws.add('close');
        const { engine } = wire([a, b]);
        engine.open();
        engine.close();
        expect([b.count('close'), logged()]).toEqual([
            1,
            [expect.stringContaining('[Kompas] apps close failed: TypeError')],
        ]);
    });

    it('marks the engine closed before it closes the sources', () => {
        const a = new Fake('a');
        const { engine, update } = wire([a]);
        engine.open();
        a.inside.set('close', () => {
            a.changed();
        });
        engine.search('q', update);
        const answers = a.count('answer');
        engine.close();
        expect(a.count('answer')).toBe(answers);
    });

    it('lists nothing after close until it opens again', () => {
        const a = new Fake('a');
        a.results = [byMatch('a1')];
        const { engine, update } = wire([a]);
        engine.open();
        engine.close();
        expect(ids(engine.search('q', update))).toEqual([]);
    });
});

describe('engine changed', () => {
    function opened(): { a: Fake; b: Fake; wiring: Wiring } {
        const a = new Fake('a');
        const b = new Fake('b');
        a.results = [byMatch('a1')];
        b.results = [at(IN_CARD, 'b1')];
        const wiring = wire([a, b]);
        wiring.engine.open();
        wiring.engine.search('q', wiring.update);
        return { a, b, wiring };
    }

    it('asks only the source that changed', () => {
        const { a, b } = opened();
        b.changed();
        expect([a.count('answer'), b.count('answer')]).toEqual([1, 2]);
    });

    it('does not search any source again', () => {
        const { a, b } = opened();
        b.changed();
        expect([a.count('search'), b.count('search')]).toEqual([1, 1]);
    });

    it('passes on the full list with the last answer of every other source', () => {
        const { b, wiring } = opened();
        b.results = [at(IN_CARD, 'b1'), at(IN_CARD, 'b2')];
        b.changed();
        expect(wiring.updates.map(ids)).toEqual([['a1', 'b1', 'b2']]);
    });

    it('does not move the results of the other sources when one changes', () => {
        const { a, b, wiring } = opened();
        a.results = [byMatch('a-new')];
        b.changed();
        expect(wiring.updates.map(ids)).toEqual([['a1', 'b1']]);
    });

    it('does nothing for a changed from an earlier opening', () => {
        const { b, wiring } = opened();
        const stale = b.changed;
        wiring.engine.close();
        wiring.engine.open();
        wiring.engine.search('q', wiring.update);
        const answers = b.count('answer');
        stale();
        expect([b.count('answer'), wiring.updates]).toEqual([answers, []]);
    });

    it('does something for a changed from the current opening after a reopen', () => {
        const { b, wiring } = opened();
        wiring.engine.close();
        wiring.engine.open();
        wiring.engine.search('q', wiring.update);
        b.changed();
        expect(wiring.updates.map(ids)).toEqual([['a1', 'b1']]);
    });

    it('does nothing for a changed after close', () => {
        const { b, wiring } = opened();
        wiring.engine.close();
        const answers = b.count('answer');
        b.changed();
        expect([b.count('answer'), wiring.updates]).toEqual([answers, []]);
    });

    it('does nothing for a changed before the first search', () => {
        const b = new Fake('b');
        const { engine, updates } = wire([b]);
        engine.open();
        b.changed();
        expect([b.count('answer'), updates]).toEqual([0, []]);
    });

    it('does not pass on a changed from inside open()', () => {
        const b = new Fake('b');
        b.inside.set('open', () => {
            b.changed();
        });
        const { engine, update, updates } = wire([b]);
        engine.open();
        engine.search('q', update);
        expect([b.count('answer'), updates]).toEqual([1, []]);
    });

    it('does not pass on a changed from inside search()', () => {
        const b = new Fake('b');
        b.inside.set('search', () => {
            b.changed();
        });
        const { engine, update, updates } = wire([b]);
        engine.open();
        engine.search('q', update);
        expect([b.count('answer'), updates]).toEqual([1, []]);
    });

    it('does not pass on a changed from inside answer()', () => {
        const b = new Fake('b');
        const { engine, update, updates } = wire([b]);
        engine.open();
        engine.search('q', update);
        b.inside.set('answer', () => {
            b.changed();
        });
        b.changed();
        expect([b.count('answer'), updates.length]).toEqual([2, 1]);
    });

    it('lists the results of the sources that did not throw when one throws in answer()', () => {
        const { b, wiring } = opened();
        b.throws.add('answer');
        b.changed();
        expect(wiring.updates.map(ids)).toEqual([['a1']]);
    });

    it('logs a source that throws in answer() by name', () => {
        const { b } = opened();
        b.throws.add('answer');
        b.changed();
        expect(logged()).toEqual([expect.stringContaining('[Kompas] b answer failed: TypeError')]);
    });

    it('logs an update that throws and keeps the engine working', () => {
        const { b, wiring } = opened();
        wiring.engine.search('q2', () => {
            throw new TypeError('invented failure');
        });
        b.changed();
        b.changed();
        expect(logged()).toEqual([
            expect.stringContaining('[Kompas] results update failed: TypeError'),
            expect.stringContaining('[Kompas] results update failed: TypeError'),
        ]);
    });
});

describe('engine failing calls', () => {
    it('lists the other sources when a search throws, and logs it by name', () => {
        const a = new Fake('apps');
        const b = new Fake('windows');
        a.results = [byMatch('a1')];
        b.results = [byMatch('b1')];
        a.throws.add('search');
        const { engine, update } = wire([a, b]);
        engine.open();
        expect([ids(engine.search('q', update)), logged()]).toEqual([
            ['b1'],
            [expect.stringContaining('[Kompas] apps search failed: TypeError')],
        ]);
    });

    it('does not ask a source for its answer when its search threw', () => {
        const a = new Fake('apps');
        a.throws.add('search');
        const { engine, update } = wire([a]);
        engine.open();
        engine.search('q', update);
        expect(a.count('answer')).toBe(0);
    });

    it('lists the other sources when an answer throws', () => {
        const a = new Fake('apps');
        const b = new Fake('windows');
        a.throws.add('answer');
        b.results = [byMatch('b1')];
        const { engine, update } = wire([a, b]);
        engine.open();
        expect(ids(engine.search('q', update))).toEqual(['b1']);
    });

    it('settles the progress when every source throws', () => {
        const a = new Fake('apps');
        a.throws.add('search');
        const { engine, update } = wire([a]);
        engine.open();
        expect(engine.search('q', update).progress).toEqual(SETTLED);
    });

    it('resolves with the next source when a resolve throws, and logs it by name', () => {
        const a = new Fake('apps');
        const b = new Fake('windows');
        a.throws.add('resolve');
        b.resolvable.set('f1', item('f1'));
        const { engine, update, setEmptyIds } = wire([a, b]);
        setEmptyIds(['f1']);
        engine.open();
        expect([ids(engine.search('', update)), logged()]).toEqual([
            ['f1'],
            [expect.stringContaining('[Kompas] apps resolve failed: TypeError')],
        ]);
    });

    it('leaves the typed text out of the log', () => {
        const a = new Fake('apps');
        a.throws.add('search');
        const { engine, update } = wire([a]);
        engine.open();
        engine.search('typed kompas query', update);
        expect(logged().join('\n')).not.toContain('typed kompas query');
    });
});

describe('engine identity', () => {
    it('hands the popup the same object for a result that did not change', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        a.results = [byMatch('a1')];
        b.results = [at(IN_CARD, 'b1')];
        const { engine, update, updates } = wire([a, b]);
        engine.open();
        const first = engine.search('q', update);
        b.results = [at(IN_CARD, 'b1'), at(IN_CARD, 'b2')];
        b.changed();
        expect(updates[0]?.items[0]).toBe(first.items[0]);
    });

    it('keeps the wrapper of a result whose source object is the same', () => {
        const a = new Fake('a');
        const shared = byMatch('a1');
        a.results = [shared];
        const { engine, update, updates } = wire([a]);
        engine.open();
        const first = engine.search('q', update);
        a.changed();
        expect(updates[0]?.items[0]).toBe(first.items[0]);
    });

    it('records a pick of a kept wrapper under the query of its search', () => {
        const a = new Fake('a');
        a.results = [byMatch('a1')];
        const { engine, update, updates, recorded } = wire([a]);
        engine.open();
        engine.search('te', update);
        a.changed();
        const kept = updates[0]?.items[0];
        kept?.activate('open', CONTEXT);
        expect(recorded).toEqual([['te', 'a1']]);
    });

    it('gives a result that is a new object a new wrapper', () => {
        const a = new Fake('a');
        a.results = [byMatch('a1')];
        const { engine, update, updates } = wire([a]);
        engine.open();
        const first = engine.search('q', update);
        a.results = [byMatch('a1')];
        a.changed();
        expect(updates[0]?.items[0]).not.toBe(first.items[0]);
    });

    it('keeps the resolved results of the empty state when a source changes', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        const fav = item('fav1');
        a.resolvable.set('fav1', fav);
        const { engine, update, updates, setEmptyIds } = wire([a, b]);
        setEmptyIds(['fav1']);
        engine.open();
        const first = engine.search('', update);
        b.changed();
        expect(updates[0]?.items[0]).toBe(first.items[0]);
    });
});

describe('engine empty state', () => {
    it('resolves each id through the sources in order and takes the first that knows it', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        b.resolvable.set('f1', item('f1'));
        b.resolvable.set('f2', item('f2'));
        a.resolvable.set('f2', item('f2'));
        const { engine, update, setEmptyIds } = wire([a, b]);
        setEmptyIds(['f2', 'f1']);
        engine.open();
        expect(ids(engine.search('', update))).toEqual(['f2', 'f1']);
    });

    it('drops an id that no source resolves', () => {
        const a = new Fake('a');
        a.resolvable.set('f1', item('f1'));
        const { engine, update, setEmptyIds } = wire([a]);
        setEmptyIds(['gone', 'f1']);
        engine.open();
        expect(ids(engine.search('', update))).toEqual(['f1']);
    });

    it('keeps the first results of the limit that resolve', () => {
        const a = new Fake('a');
        for (const id of ['f1', 'f2', 'f3']) a.resolvable.set(id, item(id));
        const { engine, update, setEmptyIds } = wire([a]);
        setEmptyIds(['gone', 'f1', 'f2', 'f3'], 2);
        engine.open();
        expect(ids(engine.search('', update))).toEqual(['f1', 'f2']);
    });

    it('resolves the listed ids again when a source changes, so a new state shows', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        a.resolvable.set('cmd', item('cmd'));
        const { engine, update, updates, setEmptyIds } = wire([a, b]);
        setEmptyIds(['cmd']);
        engine.open();
        engine.search('', update);
        a.resolvable.set('cmd', { ...item('cmd'), name: 'cmd, switched' });
        b.changed();
        expect(updates[0]?.items[0]?.name).toBe('cmd, switched');
    });

    it('lists a result that no longer resolves after a change as gone', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        a.resolvable.set('cmd', item('cmd'));
        const { engine, update, updates, setEmptyIds } = wire([a, b]);
        setEmptyIds(['cmd']);
        engine.open();
        engine.search('', update);
        a.resolvable.clear();
        b.changed();
        expect(updates.map(ids)).toEqual([[]]);
    });

    it('does not read the empty state again when a source changes', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        a.resolvable.set('cmd', item('cmd'));
        const { engine, update, updates, setEmptyIds } = wire([a, b]);
        setEmptyIds(['cmd']);
        engine.open();
        engine.search('', update);
        setEmptyIds(['other']);
        b.changed();
        expect(updates.map(ids)).toEqual([['cmd']]);
    });

    it('asks no source to resolve for a typed query', () => {
        const a = new Fake('a');
        const { engine, update, setEmptyIds } = wire([a]);
        setEmptyIds(['f1']);
        engine.open();
        engine.search('q', update);
        expect(a.count('resolve')).toBe(0);
    });
});

// Section 10.3: a last result is offered beside the results, so it is not counted as one.
describe('engine matched count', () => {
    it('leaves a last result out of the count', () => {
        const a = new Fake('a');
        a.results = [byMatch('app'), at({ kind: 'last' }, 'web')];
        const { engine, update } = wire([a]);
        engine.open();
        const found = engine.search('q', update);
        expect([ids(found), found.matched]).toEqual([['app', 'web'], 1]);
    });

    it('counts none when only a last result is listed', () => {
        const a = new Fake('web search');
        a.results = [at({ kind: 'last' }, 'web')];
        const { engine, update } = wire([a]);
        engine.open();
        expect(engine.search('q', update).matched).toBe(0);
    });

    it('counts a late group result in the list it passes on', () => {
        const web = new Fake('web search');
        web.results = [at({ kind: 'last' }, 'web')];
        const late = new Fake('providers');
        const { engine, updates, update } = wire([late, web]);
        engine.open();
        engine.search('q', update);
        late.results = [at(IN_CARD, 'late')];
        late.changed();
        expect([updates.map(ids), updates.map((found) => found.matched)]).toEqual([
            [['late', 'web']],
            [1],
        ]);
    });

    it('lists the other results when the last source throws', () => {
        const a = new Fake('apps');
        a.results = [byMatch('app')];
        const web = new Fake('web search');
        web.throws.add('search');
        const { engine, update } = wire([a, web]);
        engine.open();
        const found = engine.search('q', update);
        expect([ids(found), found.matched, logged()]).toEqual([
            ['app'],
            1,
            [expect.stringContaining('[Kompas] web search search failed: TypeError')],
        ]);
    });

    it('records no pick for the web search action, and still runs it', () => {
        const ran: string[] = [];
        const web = new Fake('web search');
        web.results = [
            at({ kind: 'last' }, 'web', {
                ...item('web'),
                activate: (action) => {
                    ran.push(action);
                },
            }),
        ];
        const { engine, update, recorded } = wire([web]);
        engine.open();
        engine.search('q', update).items[0]?.activate('search-web', CONTEXT);
        expect([ran, recorded]).toEqual([['search-web'], []]);
    });

    it('lists nothing and counts none before open', () => {
        const { engine, update } = wire([new Fake('a')]);
        expect(engine.search('q', update).matched).toBe(0);
    });
});

describe('engine places', () => {
    it('lists a last result after the groups, outside the cut', () => {
        const a = new Fake('a');
        a.results = [byMatch('a1'), byMatch('a2'), at({ kind: 'last' }, 'web'), at(IN_CARD, 'p1')];
        const { engine, update } = wire([a], 1);
        engine.open();
        expect(ids(engine.search('q', update))).toEqual(['a1', 'p1', 'web']);
    });

    it('never promotes a last result', () => {
        const a = new Fake('a');
        a.results = [at({ kind: 'last' }, 'web'), at({ kind: 'last' }, 'web2')];
        const { engine, update, history } = wire([a]);
        history.record('q', 'web2', Date.now());
        engine.open();
        expect(ids(engine.search('q', update))).toEqual(['web', 'web2']);
    });

    it('keeps a last result after the groups of a late answer', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        a.results = [at({ kind: 'last' }, 'web')];
        const { engine, update, updates } = wire([a, b]);
        engine.open();
        engine.search('q', update);
        b.results = [at(IN_CARD, 'p1')];
        b.changed();
        expect(updates.map(ids)).toEqual([['p1', 'web']]);
    });

    it('merges the by-match results of two sources by tier', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        a.results = [byMatch('a-sub', Tier.NameSubstring)];
        b.results = [byMatch('b-prefix', Tier.NamePrefix)];
        const { engine, update } = wire([a, b]);
        engine.open();
        expect(ids(engine.search('q', update))).toEqual(['b-prefix', 'a-sub']);
    });

    it('puts the earlier source first on a tie of tiers', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        a.results = [byMatch('a1', Tier.Keyword)];
        b.results = [byMatch('b1', Tier.Keyword)];
        const { engine, update } = wire([a, b]);
        engine.open();
        expect(ids(engine.search('q', update))).toEqual(['a1', 'b1']);
    });

    it('keeps the order of a source inside a tier', () => {
        const a = new Fake('a');
        a.results = [byMatch('z', Tier.Keyword), byMatch('a', Tier.Keyword)];
        const b = new Fake('b');
        b.results = [byMatch('m', Tier.Keyword)];
        const { engine, update } = wire([a, b]);
        engine.open();
        expect(ids(engine.search('q', update))).toEqual(['z', 'a', 'm']);
    });

    it('merges the progress of the sources', () => {
        const a = new Fake('a');
        const { engine, update } = wire([a]);
        a.answer = () => ({
            results: [],
            progress: { starting: true, outcomes: ['pending'] },
        });
        engine.open();
        expect(engine.search('q', update).progress).toEqual({
            starting: true,
            outcomes: ['pending'],
        });
    });
});

// Section 6.4: a first result is a result of the query, so the engine counts it.
describe('a first result', () => {
    it('is listed on top and counted as a result', () => {
        const source = new Fake('invented');
        source.results = [
            byMatch('app'),
            at({ kind: 'first' }, 'answer'),
            at({ kind: 'last' }, 'web'),
        ];
        const engine = new CombinedSource({
            sources: [source],
            picks: { history: new History(), record: () => undefined, forget: () => undefined },
            emptyState: () => ({ ids: [], limit: 0 }),
        });
        engine.open();
        const found = engine.search('2+2', () => undefined);
        expect(found.items.map((result) => result.id)).toEqual(['answer', 'app', 'web']);
        expect(found.matched).toBe(2);
    });
});

function partsOf(results: SearchResults): string[] {
    return results.parts.map((part) => `${part.key}=${part.items.map(({ id }) => id).join()}`);
}

// Section 5.10: the parts of the list, from top to bottom.
describe('engine parts', () => {
    function searched(...sources: Fake[]): SearchResults {
        const { engine, update } = wire(sources);
        engine.open();
        return engine.search('q', update);
    }

    it('lists the first results, the apps, the cards and the last results in that order', () => {
        const a = new Fake('a');
        a.results = [
            at({ kind: 'last' }, 'web'),
            at(inCard('links'), 'link'),
            byMatch('app'),
            at({ kind: 'first' }, 'answer'),
        ];
        expect(partsOf(searched(a))).toEqual([
            'first=answer',
            'row=app',
            'card:links=link',
            'last=web',
        ]);
    });

    it('orders the cards by the order of the sources', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        a.results = [at(inCard('windows'), 'window')];
        b.results = [at(inCard('notes'), 'note')];
        expect(partsOf(searched(a, b))).toEqual(['card:windows=window', 'card:notes=note']);
    });

    it('lists every result in the order of the parts', () => {
        const a = new Fake('a');
        a.results = [at(inCard('g'), 'p1'), byMatch('app'), at({ kind: 'last' }, 'web')];
        expect(ids(searched(a))).toEqual(['app', 'p1', 'web']);
    });

    it('leaves an empty part out', () => {
        const a = new Fake('a');
        a.results = [byMatch('app')];
        expect(partsOf(searched(a))).toEqual(['row=app']);
    });

    it('keeps the items of a card that a late result does not change', () => {
        const a = new Fake('a');
        const b = new Fake('b');
        a.results = [byMatch('app')];
        const { engine, update, updates } = wire([a, b]);
        engine.open();
        const before = engine.search('q', update);
        b.results = [at(inCard('g'), 'late')];
        b.changed();
        expect(updates[0]?.items[0]).toBe(before.items[0]);
    });

    it('stands the cards of the empty state in the order of their sources', () => {
        const apps = new Fake('apps');
        const links = new Fake('links');
        const windows = new Fake('windows');
        links.home = inCard('links');
        windows.home = inCard('windows');
        apps.resolvable.set('app', item('app'));
        apps.resolvable.set('other', item('other'));
        links.resolvable.set('link', item('link'));
        windows.resolvable.set('window', item('window'));
        const wiring = wire([apps, links, windows]);
        wiring.setEmptyIds(['window', 'other', 'link', 'app']);
        wiring.engine.open();
        expect(partsOf(wiring.engine.search('', wiring.update))).toEqual([
            'row=other,app',
            'card:links=link',
            'card:windows=window',
        ]);
    });
});

// Section 10.16: a typed host is a result, and one that waits is not selected by Kompas.
describe('engine offered results', () => {
    const typedHost = (waits: boolean) => at({ kind: 'offered', waits }, 'host');
    const search = (...results: PlacedResult[]) => {
        const a = new Fake('a');
        a.results = results;
        const { engine, update, recorded } = wire([a]);
        engine.open();
        return { found: engine.search('q', update), recorded };
    };

    it('lists it above the web search and counts it, selectable', () => {
        const { found } = search(at({ kind: 'last' }, 'web'), typedHost(false));
        expect([ids(found), found.matched, found.selectable]).toEqual([['host', 'web'], 1, 1]);
        expect(found.parts.map((part) => part.kind)).toEqual(['last']);
    });

    it('counts one that waits, and leaves it unselectable', () => {
        const { found } = search(at({ kind: 'last' }, 'web'), typedHost(true));
        expect([found.matched, found.selectable]).toEqual([1, 0]);
    });

    it('selects what stands above one that waits', () => {
        const { found } = search(typedHost(true), byMatch('app'));
        expect([ids(found), found.matched, found.selectable]).toEqual([['app', 'host'], 2, 1]);
    });
});

describe('engine forget picks', () => {
    function picked(): Wiring & { readonly source: Fake; readonly listed: () => SearchResults } {
        const source = new Fake('a');
        source.results = [byMatch('tea'), byMatch('text')].map(({ item: made, at: position }) => ({
            item: { ...made, actions: ['open'] },
            at: position,
        }));
        const wiring = wire([source]);
        wiring.history.record('te', 'text', Date.now());
        wiring.engine.open();
        return { ...wiring, source, listed: () => wiring.engine.search('te', wiring.update) };
    }

    it('ends the actions of a result that an entry applies to, and of no other', () => {
        const { listed } = picked();
        expect(listed().items.map(({ id, actions }) => [id, ...actions])).toEqual([
            ['text', 'open', 'forget-picks'],
            ['tea', 'open'],
        ]);
    });

    it('offers nothing when the stored prefix does not apply to the query', () => {
        const { engine, update } = picked();
        const results = engine.search('tex', update);
        expect(results.items.flatMap(({ actions }) => actions)).toEqual(['open', 'open']);
    });

    it('lists the new order at once, without asking the sources', () => {
        const { engine, listed, source } = picked();
        listed();
        const calls = [...source.calls];
        const results = engine.forget('text');
        expect(results?.items.map(({ id, actions }) => [id, ...actions])).toEqual([
            ['tea', 'open'],
            ['text', 'open'],
        ]);
        expect(source.calls).toEqual(calls);
    });

    it('reads the recent picks again in the empty state', () => {
        const a = new Fake('a');
        a.resolvable.set('tea', item('tea'));
        a.resolvable.set('text', item('text'));
        const history = new History();
        history.record('te', 'tea', 1);
        history.record('te', 'text', 2);
        const engine = new CombinedSource({
            sources: [a],
            picks: {
                history,
                record: () => undefined,
                forget: (id) => {
                    history.forget(id);
                },
            },
            emptyState: () => ({ ids: history.recent(), limit: Infinity }),
        });
        engine.open();
        expect(ids(engine.search('', () => undefined))).toEqual(['text', 'tea']);
        expect(engine.forget('text')?.items.map(({ id }) => id)).toEqual(['tea']);
    });

    it('returns nothing while closed or before a search', () => {
        const { engine } = picked();
        expect(engine.forget('text')).toBeNull();
        engine.close();
        expect(engine.forget('text')).toBeNull();
    });
});

const WAITING: Answer['progress'] = { starting: false, outcomes: ['pending'] };
const WEB: PlacedResult = at({ kind: 'last' }, 'web');

describe('engine near matches', () => {
    function opened(...sources: Fake[]): Wiring {
        const wiring = wire(sources);
        wiring.engine.open();
        return wiring;
    }

    function withNear(name: string, ...nearby: string[]): Nearby {
        const source = new Nearby(name);
        source.nearby = nearby.map((id) => byMatch(id));
        return source;
    }

    it('lists them above the web row when a settled search found nothing', () => {
        const apps = withNear('apps', 'a1');
        const commands = withNear('commands', 'c1');
        const web = new Fake('web');
        web.results = [WEB];
        const { engine, update } = opened(apps, commands, web);
        const found = engine.search('q', update);
        expect([ids(found), found.matched, found.selectable]).toEqual([['a1', 'c1', 'web'], 2, 2]);
    });

    it.each<[string, PlacedResult]>([
        ['an app', byMatch('found')],
        ['a card result', at(IN_CARD, 'found')],
        ['an answer', at({ kind: 'first' }, 'found')],
        ['an offered address', at({ kind: 'offered', waits: true }, 'found')],
    ])('asks for none beside %s', (_what, placed) => {
        const apps = withNear('apps', 'a1');
        const other = new Fake('other');
        other.results = [placed];
        const { engine, update } = opened(apps, other);
        expect(ids(engine.search('q', update))).toEqual(['found']);
        expect(apps.count('near')).toBe(0);
    });

    it('waits until every source settled, and then asks once', () => {
        const apps = withNear('apps', 'a1');
        const slow = new Fake('providers');
        slow.progress = WAITING;
        const { engine, update, updates } = opened(apps, slow);
        expect(ids(engine.search('q', update))).toEqual([]);
        expect(apps.count('near')).toBe(0);
        slow.progress = SETTLED;
        slow.changed();
        slow.changed();
        expect(updates.map((results) => ids(results))).toEqual([['a1'], ['a1']]);
        expect(apps.count('near')).toBe(1);
    });

    it('drops them when a result arrives, and asks again when their source changed', () => {
        const apps = withNear('apps', 'a1');
        const late = new Fake('late');
        const { engine, update, updates } = opened(apps, late);
        engine.search('q', update);
        apps.nearby = [byMatch('a2')];
        apps.changed();
        late.results = [byMatch('found')];
        late.changed();
        expect(updates.map((results) => ids(results))).toEqual([['a2'], ['found']]);
    });

    it('starts anew for the next query', () => {
        const apps = withNear('apps', 'a1');
        const { engine, update } = opened(apps);
        engine.search('q', update);
        apps.nearby = [];
        expect(ids(engine.search('r', update))).toEqual([]);
    });

    it('asks for none for an empty query', () => {
        const apps = withNear('apps', 'a1');
        const { engine, update } = opened(apps);
        engine.search('  ', update);
        expect(apps.count('near')).toBe(0);
    });

    it('ranks them by the pick history and records a pick', () => {
        const apps = withNear('apps', 'a1', 'a2');
        const { engine, update, history, recorded } = opened(apps);
        history.record('q', 'a2', Date.now());
        const found = engine.search('q', update);
        expect(ids(found)).toEqual(['a2', 'a1']);
        found.items[0]?.activate('open', CONTEXT);
        expect(recorded).toEqual([['q', 'a2']]);
    });

    it('lists the others when one source throws, and logs it by name', () => {
        const apps = withNear('apps', 'a1');
        const commands = withNear('commands', 'c1');
        apps.throws.add('near');
        const { engine, update } = opened(apps, commands);
        expect(ids(engine.search('q', update))).toEqual(['c1']);
        expect(logged()).toEqual([expect.stringContaining('[Kompas] apps near failed: TypeError')]);
    });
});
