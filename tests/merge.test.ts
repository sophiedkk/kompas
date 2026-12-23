import { describe, expect, it } from 'vitest';

import { Tier } from '../src/lib/match.js';
import { arrange, list, type Placed, type Position } from '../src/lib/merge.js';

interface Item {
    readonly id: string;
}

function placed(id: string, at: Position): Placed<Item> {
    return { item: { id }, at };
}

function matching(id: string, tier: Tier): Placed<Item> {
    return placed(id, { kind: 'match', tier });
}

function ids(items: readonly Item[]): string[] {
    return items.map((item) => item.id);
}

function noScore(): number {
    return 0;
}

describe('arrange by match', () => {
    it('merges the results of two sources by tier', () => {
        const apps = [matching('a-prefix', Tier.NamePrefix), matching('a-sub', Tier.NameSubstring)];
        const commands = [matching('c-word', Tier.NameWordStart)];
        expect(ids(arrange([apps, commands]).local)).toEqual(['a-prefix', 'c-word', 'a-sub']);
    });

    it('puts the earlier source first on a tie', () => {
        const first = [matching('first', Tier.Keyword)];
        const second = [matching('second', Tier.Keyword)];
        expect(ids(arrange([first, second]).local)).toEqual(['first', 'second']);
    });

    it('keeps the earlier source first on a tie whatever the ids', () => {
        const first = [matching('z', Tier.Keyword)];
        const second = [matching('a', Tier.Keyword)];
        expect(ids(arrange([first, second]).local)).toEqual(['z', 'a']);
    });

    it('keeps the order of one source inside a tier', () => {
        const apps = [matching('b', Tier.Keyword), matching('a', Tier.Keyword)];
        const commands = [matching('c', Tier.Keyword)];
        expect(ids(arrange([apps, commands]).local)).toEqual(['b', 'a', 'c']);
    });

    it('keeps the order of a later source inside a tier when an earlier one has none', () => {
        const second = [matching('y', Tier.GenericName), matching('x', Tier.GenericName)];
        expect(ids(arrange([[], second]).local)).toEqual(['y', 'x']);
    });
});

describe('arrange beside', () => {
    it('places a result right before the by-match result with its id', () => {
        const apps = [matching('app-1', Tier.NamePrefix), matching('app-2', Tier.NamePrefix)];
        const windows = [placed('win', { kind: 'beside', appId: 'app-2' })];
        expect(ids(arrange([apps, windows]).local)).toEqual(['app-1', 'win', 'app-2']);
    });

    it('places a result whose owner is not listed after all by-match results', () => {
        const apps = [matching('app-1', Tier.NamePrefix)];
        const windows = [
            placed('stray', { kind: 'beside', appId: 'gone' }),
            placed('none', { kind: 'beside', appId: null }),
        ];
        expect(ids(arrange([apps, windows]).local)).toEqual(['app-1', 'stray', 'none']);
    });

    it('places a result beside a by-match result of a source that comes after it', () => {
        const windows = [placed('win', { kind: 'beside', appId: 'cmd' })];
        const commands = [matching('cmd', Tier.NamePrefix)];
        expect(ids(arrange([windows, commands]).local)).toEqual(['win', 'cmd']);
    });
});

describe('arrange groups and last', () => {
    it('keeps the groups out of the by-match results', () => {
        const answer = [
            placed('p1', { kind: 'group', id: 'g1' }),
            matching('app', Tier.NamePrefix),
        ];
        expect(ids(arrange([answer]).local)).toEqual(['app']);
    });

    it('lists the groups in the order of the sources and of each answer', () => {
        const one = [
            placed('p1', { kind: 'group', id: 'g1' }),
            placed('p2', { kind: 'group', id: 'g1' }),
        ];
        const two = [placed('q1', { kind: 'group', id: 'g2' })];
        expect(arrange([one, two]).groups.map(({ item }) => item.id)).toEqual(['p1', 'p2', 'q1']);
    });

    it('collects the last results apart', () => {
        const answer = [placed('web', { kind: 'last' }), matching('app', Tier.NamePrefix)];
        expect(ids(arrange([answer]).last)).toEqual(['web']);
    });
});

describe('list', () => {
    function score(scores: Record<string, number>): (item: Item) => number {
        return (item) => scores[item.id] ?? 0;
    }

    it('promotes before the cut', () => {
        const apps = ['a1', 'a2', 'a3'].map((id) => matching(id, Tier.NamePrefix));
        const result = list(arrange([apps]), { limit: 2, score: score({ a3: 5 }) });
        expect(ids(result)).toEqual(['a3', 'a1']);
    });

    it('does not cut the groups or the last results', () => {
        const answer = [
            matching('a1', Tier.NamePrefix),
            matching('a2', Tier.NamePrefix),
            placed('p1', { kind: 'group', id: 'g' }),
            placed('web', { kind: 'last' }),
        ];
        expect(ids(list(arrange([answer]), { limit: 1, score: noScore }))).toEqual([
            'a1',
            'p1',
            'web',
        ]);
    });

    it('promotes inside a group and never across groups', () => {
        const answer = [
            placed('p1', { kind: 'group', id: 'g1' }),
            placed('p2', { kind: 'group', id: 'g1' }),
            placed('q1', { kind: 'group', id: 'g2' }),
        ];
        const result = list(arrange([answer]), { limit: 9, score: score({ p2: 1, q1: 9 }) });
        expect(ids(result)).toEqual(['p2', 'p1', 'q1']);
    });

    it('never promotes a last result', () => {
        const answer = [placed('web', { kind: 'last' }), placed('web2', { kind: 'last' })];
        expect(ids(list(arrange([answer]), { limit: 9, score: score({ web2: 9 }) }))).toEqual([
            'web',
            'web2',
        ]);
    });

    it('lists the fixed results as given, uncut and unpromoted', () => {
        const fixed = [{ id: 'f2' }, { id: 'f1' }];
        const answer = [matching('app', Tier.NamePrefix), placed('p1', { kind: 'group', id: 'g' })];
        const result = list(arrange([answer]), {
            limit: 1,
            score: score({ f1: 9 }),
            fixed,
        });
        expect(ids(result)).toEqual(['f2', 'f1', 'p1']);
    });

    it('lists nothing by match for a limit of zero', () => {
        const answer = [matching('app', Tier.NamePrefix)];
        expect(list(arrange([answer]), { limit: 0, score: noScore })).toEqual([]);
    });
});

describe('a first result', () => {
    const answer = placed('answer', { kind: 'first' });
    const apps = [matching('app-1', Tier.NamePrefix), matching('app-2', Tier.NamePrefix)];

    it('goes above the by-match results of an earlier source', () => {
        const arranged = arrange([apps, [answer]]);
        expect(ids(list(arranged, { limit: 8, score: noScore }))).toEqual([
            'answer',
            'app-1',
            'app-2',
        ]);
    });

    it('stays outside the cut', () => {
        const arranged = arrange([apps, [answer]]);
        expect(ids(list(arranged, { limit: 1, score: noScore }))).toEqual(['answer', 'app-1']);
    });

    it('keeps its place whatever the history says', () => {
        const other = placed('second', { kind: 'first' });
        const arranged = arrange([apps, [answer, other]]);
        const score = (item: Item): number => (item.id === 'second' || item.id === 'app-2' ? 5 : 0);
        expect(ids(list(arranged, { limit: 8, score }))).toEqual([
            'answer',
            'second',
            'app-2',
            'app-1',
        ]);
    });
});
