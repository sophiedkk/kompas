import { describe, expect, it } from 'vitest';

import { rankNearCommands } from '../src/lib/commands.js';
import { Tier } from '../src/lib/match.js';
import { allowsNearMatch, nearQuery, nearTier, rankNearApps } from '../src/lib/near.js';

function tier(query: string, name: string): Tier | null {
    const typed = nearQuery(query);
    return typed === null ? null : nearTier(typed, name);
}

describe('nearTier', () => {
    it.each([
        ['a missing letter', 'firfox'],
        ['a missing letter at the typed end', 'firfo'],
        ['an extra letter', 'fireefox'],
        ['an extra last letter', 'firefoxx'],
        ['a wrong letter', 'firefex'],
        ['a wrong last letter', 'firefoz'],
        ['two swapped letters', 'fierfox'],
        ['two swapped last letters', 'firefxo'],
    ])('finds a name despite %s', (_mistake, query) => {
        expect(tier(query, 'Firefox')).toBe(Tier.NamePrefix);
    });

    it.each([
        ['two missing letters', 'firfx'],
        ['two wrong letters', 'fyrefux'],
        ['two swaps', 'ifrefxo'],
        ['a swap of letters that are not neighbours', 'fofeirx'],
        ['a wrong first letter', 'girefox'],
        ['a missing first letter', 'irefox'],
        ['swapped first letters', 'ifrefox'],
        ['an extra first letter', 'xfirefox'],
    ])('does not find a name with %s', (_mistake, query) => {
        expect(tier(query, 'Firefox')).toBeNull();
    });

    it('needs four letters', () => {
        expect(nearQuery('fir')).toBeNull();
        expect(nearQuery('fi r')).toBeNull();
        expect(nearQuery('f1r3')).toBeNull();
        expect(tier('firx', 'Firefox')).toBe(Tier.NamePrefix);
    });

    it('compares folded texts', () => {
        expect(tier('Calandrier', 'Câlendrier')).toBe(Tier.NamePrefix);
        expect(tier('éditer', 'Editor')).toBe(Tier.NamePrefix);
    });

    it('compares with every word start, and with the words that follow', () => {
        expect(tier('stduio', 'Visual Studio Code')).toBe(Tier.NameWordStart);
        expect(tier('visaul studio', 'Visual Studio Code')).toBe(Tier.NamePrefix);
        expect(tier('visualstudio', 'Visual Studio Code')).toBe(Tier.NamePrefix);
        expect(tier('tudio', 'Visual Studio Code')).toBeNull();
    });
});

const APPS = ['Firewall', 'Mozilla Firefox', 'Firefly', 'Notes'].map((name) => ({
    id: `${name}.desktop`,
    name,
    keywords: ['firfox'],
    genericName: null,
    executable: null,
}));

describe('rankNearApps', () => {
    it('ranks a name start before a later word, then by use and name', () => {
        const ids = (use: Map<string, number>) =>
            rankNearApps('firew', APPS, use).map(({ app }) => app.name);
        expect(ids(new Map())).toEqual(['Firefly', 'Firewall', 'Mozilla Firefox']);
        expect(ids(new Map([['Firewall.desktop', 0]]))).toEqual([
            'Firewall',
            'Firefly',
            'Mozilla Firefox',
        ]);
    });

    it('matches names only, and nothing for a short query', () => {
        expect(rankNearApps('firfox', APPS).map(({ app }) => app.name)).toEqual([
            'Mozilla Firefox',
        ]);
        expect(rankNearApps('fir', APPS)).toEqual([]);
    });
});

describe('rankNearCommands', () => {
    const command = (id: string, name: string, englishName = name) => ({
        id,
        name,
        englishName,
        keywords: ['darkroom'],
    });

    it('matches the translated and the English name, and not the keywords', () => {
        const dark = command('dark-style', 'Donkere stijl', 'Dark Style');
        const found = (query: string) =>
            rankNearCommands(query, [dark]).map((ranked) => ranked.command.id);
        expect(found('donkre')).toEqual(['dark-style']);
        expect(found('drak style')).toEqual(['dark-style']);
        expect(found('darkroon')).toEqual([]);
        expect(found('dra')).toEqual([]);
    });

    it('leaves out a command that ends the session or deletes something', () => {
        const commands = [
            { ...command('power-off', 'Power Off'), ownAction: 'run-power' as const },
            { ...command('clear', 'Power Clear'), ownAction: 'clear-clips' as const },
            { ...command('history', 'Power History'), ownAction: 'show-history' as const },
        ];
        expect(rankNearCommands('powre', commands).map((ranked) => ranked.command.id)).toEqual([
            'history',
        ]);
        expect(allowsNearMatch(undefined)).toBe(true);
    });
});
