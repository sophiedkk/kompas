import { describe, expect, it } from 'vitest';

import { Tier } from '../src/lib/match.js';
import { arrange, list, type Part, type Placed, type Position } from '../src/lib/merge.js';

interface Item {
    readonly id: string;
}

function placed(id: string, at: Position): Placed<Item> {
    return { item: { id }, at };
}

function inRow(id: string, tier: Tier = Tier.NamePrefix): Placed<Item> {
    return placed(id, { kind: 'row', tier });
}

function inCard(id: string, card: string): Placed<Item> {
    return placed(id, { kind: 'card', card: { id: card } });
}

function ids(items: readonly Item[]): string[] {
    return items.map((item) => item.id);
}

function shape(parts: readonly Part<Item>[]): [string, string[]][] {
    return parts.map((part) => [part.key, ids(part.items)]);
}

interface Given {
    readonly limit?: number;
    readonly scores?: Record<string, number>;
    readonly ranked?: boolean;
    readonly aliased?: Placed<Item>;
}

function listed(
    answers: readonly (readonly Placed<Item>[])[],
    { limit = 9, scores = {}, ranked = true, aliased }: Given = {},
): [string, string[]][] {
    return shape(
        list(arrange(answers), {
            limit,
            score: (item) => scores[item.id] ?? 0,
            ranked,
            aliased: aliased ?? null,
        }),
    );
}

describe('arrange apps and commands', () => {
    it('merges the results of two sources by tier', () => {
        const apps = [inRow('a-prefix'), inRow('a-sub', Tier.NameSubstring)];
        const commands = [inRow('c-word', Tier.NameWordStart)];
        expect(ids(arrange([apps, commands]).row)).toEqual(['a-prefix', 'c-word', 'a-sub']);
    });

    it('puts the earlier source first on a tie, whatever the ids', () => {
        const first = [inRow('z', Tier.Keyword)];
        const second = [inRow('a', Tier.Keyword)];
        expect(ids(arrange([first, second]).row)).toEqual(['z', 'a']);
    });

    it('keeps the order of one source inside a tier', () => {
        const apps = [inRow('b', Tier.Keyword), inRow('a', Tier.Keyword)];
        const commands = [inRow('c', Tier.Keyword)];
        expect(ids(arrange([apps, commands]).row)).toEqual(['b', 'a', 'c']);
    });

    it('keeps the order of a later source inside a tier when an earlier one has none', () => {
        const second = [inRow('y', Tier.GenericName), inRow('x', Tier.GenericName)];
        expect(ids(arrange([[], second]).row)).toEqual(['y', 'x']);
    });
});

describe('arrange cards', () => {
    it('gathers the results of a card in the order given', () => {
        const source = [inCard('p1', 'g1'), inCard('q1', 'g2'), inCard('p2', 'g1')];
        expect(arrange([source]).cards.map(({ card, items }) => [card.id, ids(items)])).toEqual([
            ['g1', ['p1', 'p2']],
            ['g2', ['q1']],
        ]);
    });

    it('orders the cards by the order of the sources', () => {
        const links = [inCard('l', 'links')];
        const windows = [inCard('w', 'windows')];
        expect(arrange([links, windows]).cards.map(({ card }) => card.id)).toEqual([
            'links',
            'windows',
        ]);
    });

    it('keeps the first and last results apart from the cards', () => {
        const source = [
            placed('answer', { kind: 'first' }),
            placed('web', { kind: 'last' }),
            inCard('p', 'g'),
        ];
        const arranged = arrange([source]);
        expect([ids(arranged.first), ids(arranged.last), arranged.row]).toEqual([
            ['answer'],
            ['web'],
            [],
        ]);
    });
});

// Section 5.10: the order of the parts.
describe('list', () => {
    const answers = [
        [inRow('app'), inCard('link', 'links'), inCard('window', 'windows')],
        [placed('answer', { kind: 'first' }), placed('web', { kind: 'last' })],
    ];

    it('lists the parts from top to bottom', () => {
        expect(listed(answers)).toEqual([
            ['first', ['answer']],
            ['row', ['app']],
            ['card:links', ['link']],
            ['card:windows', ['window']],
            ['last', ['web']],
        ]);
    });

    it('leaves an empty part out', () => {
        expect(listed([[inRow('app')]])).toEqual([['row', ['app']]]);
    });

    it('lists nothing for no results', () => {
        expect(listed([])).toEqual([]);
    });

    it('gives a card its card', () => {
        const [part] = list(arrange([[inCard('p', 'g')]]), {
            limit: 1,
            score: () => 0,
            ranked: true,
            aliased: null,
        });
        expect(part?.card).toEqual({ id: 'g' });
    });

    it('promotes the apps before the cut', () => {
        const apps = ['a1', 'a2', 'a3'].map((id) => inRow(id));
        expect(listed([apps], { limit: 2, scores: { a3: 5 } })).toEqual([['row', ['a3', 'a1']]]);
    });

    it('does not cut the cards, the first or the last results', () => {
        expect(listed(answers, { limit: 0 })).toEqual([
            ['first', ['answer']],
            ['card:links', ['link']],
            ['card:windows', ['window']],
            ['last', ['web']],
        ]);
    });

    it('promotes inside a card and never across parts', () => {
        const source = [inCard('p1', 'g1'), inCard('p2', 'g1'), inCard('q1', 'g2'), inRow('app')];
        expect(listed([source], { scores: { p2: 1, q1: 9 } })).toEqual([
            ['row', ['app']],
            ['card:g1', ['p2', 'p1']],
            ['card:g2', ['q1']],
        ]);
    });

    it('never promotes a first or a last result', () => {
        const source = [
            placed('one', { kind: 'first' }),
            placed('two', { kind: 'first' }),
            placed('web', { kind: 'last' }),
            placed('web2', { kind: 'last' }),
        ];
        expect(listed([source], { scores: { two: 9, web2: 9 } })).toEqual([
            ['first', ['one', 'two']],
            ['last', ['web', 'web2']],
        ]);
    });

    it('lists the picks of the empty state as given, uncut and unpromoted', () => {
        const source = [inRow('f2'), inRow('f1'), inCard('w2', 'w'), inCard('w1', 'w')];
        const given = { limit: 1, ranked: false, scores: { f1: 9, w1: 9 } };
        expect(listed([source], given)).toEqual([
            ['row', ['f2', 'f1']],
            ['card:w', ['w2', 'w1']],
        ]);
    });
});

// Section 10.16: a typed host stands in the card headed Web, above the web search.
describe('list an offered result', () => {
    const web = [placed('web', { kind: 'last' })];
    const host = (waits: boolean) => [placed('host', { kind: 'offered', waits })];

    it.each([false, true])('puts it above the web search, waiting %s', (waits) => {
        expect(listed([web, host(waits), [inRow('app')]])).toEqual([
            ['row', ['app']],
            ['last', ['host', 'web']],
        ]);
    });

    it('never promotes it, and keeps it without a web search row', () => {
        expect(listed([host(false)], { scores: { host: 9 }, limit: 0 })).toEqual([
            ['last', ['host']],
        ]);
    });
});

describe('list an aliased result', () => {
    const answer = placed('answer', { kind: 'first' });
    const answers = [[inRow('app'), inCard('link', 'links')], [answer]];

    it('puts an aliased app first and the apps above an answer', () => {
        expect(listed(answers, { aliased: inRow('zz') })).toEqual([
            ['row', ['zz', 'app']],
            ['first', ['answer']],
            ['card:links', ['link']],
        ]);
    });

    // Section 5.12: the apps and commands are cut to one row, which the aliased one leads.
    it('counts an aliased app against the cut, so the row stays one line', () => {
        expect(listed([[inRow('app')]], { limit: 1, aliased: inRow('zz') })).toEqual([
            ['row', ['zz']],
        ]);
    });

    it('puts an aliased card result above an answer, in the part without a heading', () => {
        expect(listed(answers, { aliased: inCard('zz', 'links') })).toEqual([
            ['first', ['zz', 'answer']],
            ['row', ['app']],
            ['card:links', ['link']],
        ]);
    });
});
