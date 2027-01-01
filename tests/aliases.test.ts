import { describe, expect, it } from 'vitest';

import {
    type Alias,
    ALIAS_LIMIT,
    aliasOf,
    changeAliases,
    checkAlias,
    matchAlias,
    parseAliasEntries,
    readAliases,
    restoreAlias,
    toAliasEntry,
} from '../src/lib/aliases.js';

function alias(word: string, id = `${word}.desktop`, name = `Invented ${word}`): Alias {
    return { alias: word, id, name };
}

describe('checkAlias', () => {
    it.each(['a', 'Été', 'web mail', 'x'.repeat(ALIAS_LIMIT), 'b2 !;'])('accepts %j', (word) => {
        expect(checkAlias(alias(word, 'one'), [])).toEqual({ alias: null, id: null });
    });

    it.each([
        ['', 'empty'],
        ['x'.repeat(ALIAS_LIMIT + 1), 'too-long'],
        [' ff', 'spaces'],
        ['ff ', 'spaces'],
        ['2ff', 'letter'],
        ['!w', 'letter'],
        [';a', 'letter'],
    ])('refuses %j as %s', (word, problem) => {
        expect(checkAlias(alias(word, 'one'), []).alias).toBe(problem);
    });

    it('counts a character outside the BMP once', () => {
        const word = `a${'𝔸'.repeat(ALIAS_LIMIT - 1)}`;
        expect(checkAlias(alias(word, 'one'), []).alias).toBeNull();
    });

    it('refuses an alias that another has, without case and accents', () => {
        expect(checkAlias(alias('ÉF', 'two'), [alias('ef', 'one')]).alias).toBe('taken');
    });

    it('refuses an empty result id', () => {
        expect(checkAlias(alias('ff', ''), []).id).toBe('empty');
    });

    it('refuses a second alias of one result', () => {
        expect(checkAlias(alias('gg', 'one'), [alias('ff', 'one')]).id).toBe('taken');
    });
});

describe('the setting', () => {
    it('is read as alias, result id and name', () => {
        expect(parseAliasEntries([['ff', 'one', 'Invented']])).toEqual([
            alias('ff', 'one', 'Invented'),
        ]);
        expect(toAliasEntry(alias('ff', 'one', 'Invented'))).toEqual(['ff', 'one', 'Invented']);
    });

    it.each([null, 'x', [['a', 'b']], [['a', 'b', 1]]])('refuses the value %j', (value) => {
        expect(() => parseAliasEntries(value)).toThrow('not a list of three texts');
    });

    it('skips broken entries, keeps the first of two, and counts the skipped', () => {
        const first = alias('ff', 'one');
        const other = alias('gg', 'two');
        const read = readAliases([
            alias('1x', 'x'),
            first,
            alias('FF', 'three'),
            alias('hh', 'one'),
            alias('ok', ''),
            other,
        ]);
        expect(read).toEqual({ aliases: [first, other], skipped: 4 });
    });
});

describe('matchAlias', () => {
    const list = [alias('Café', 'one'), alias('web mail', 'two')];

    it.each(['café', 'CAFE', '  cafe '])('matches the whole query %j', (query) => {
        expect(matchAlias(query, list)?.id).toBe('one');
    });

    it.each(['', 'caf', 'cafes', 'web', 'web  mail'])('matches nothing for %j', (query) => {
        expect(matchAlias(query, list)).toBeNull();
    });
});

describe('aliasOf', () => {
    it('takes the entry Kompas uses over an earlier broken one', () => {
        const used = alias('ff', 'one');
        expect(aliasOf([alias('1x', 'one'), used], 'one')).toBe(used);
    });

    it('takes a broken entry when the result has no other, so it can be repaired', () => {
        const broken = alias('1x', 'one');
        expect(aliasOf([broken], 'one')).toBe(broken);
    });

    it('is null for a result without one', () => {
        expect(aliasOf([alias('ff', 'one')], 'two')).toBeNull();
    });
});

describe('changeAliases', () => {
    const one = alias('ff', 'one');
    const two = alias('gg', 'two');

    it('adds an alias at the end', () => {
        expect(changeAliases([one], null, two)).toEqual([one, two]);
    });

    it('changes an alias in its place', () => {
        const next = alias('hh', 'one');
        expect(changeAliases([one, two], one, next)).toEqual([next, two]);
    });

    it('leaves one alias for the result it saves', () => {
        const next = alias('hh', 'one');
        expect(changeAliases([alias('1x', 'one'), two, one], one, next)).toEqual([two, next]);
    });

    it('removes only the entry given', () => {
        const broken = alias('1x', 'one');
        expect(changeAliases([broken, one, two], one, null)).toEqual([broken, two]);
    });
});

describe('restoreAlias', () => {
    const removed = alias('ff', 'one');
    const other = alias('gg', 'two');
    const last = alias('hh', 'three');
    const before = [other, removed, last];

    it('puts the alias back where it was', () => {
        expect(restoreAlias([other, last], before, removed)).toEqual({
            kind: 'restore',
            aliases: before,
        });
    });

    it('keeps the same alias that another result has by now', () => {
        const newer = alias('FF', 'four');
        expect(restoreAlias([other, last, newer], before, removed)).toEqual({
            kind: 'taken',
            holder: newer,
        });
    });

    it('keeps the alias that the result has by now', () => {
        const newer = alias('ii', 'one');
        expect(restoreAlias([other, last, newer], before, removed)).toEqual({ kind: 'replaced' });
    });

    it('puts an alias that was not in use back at the end', () => {
        const skipped = alias('ff', 'five');
        const held = [removed, skipped, other];
        expect(restoreAlias([removed, other], held, skipped)).toEqual({
            kind: 'restore',
            aliases: [removed, other, skipped],
        });
    });
});
