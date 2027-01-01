import { describe, expect, it } from 'vitest';

import { Tier } from '../src/lib/match.js';
import {
    changeLinks,
    checkLink,
    hasProblems,
    linkAddress,
    linksByKeyword,
    linkSearchLabel,
    parseEntries,
    parsePrefixed,
    type QuickLink,
    rankLinks,
    readLinks,
    restoreLink,
    searchLinkFor,
    toEntry,
} from '../src/lib/quick-links.js';
import type { AddressParts } from '../src/lib/web-search.js';

// Stands in for GLib.Uri: a scheme and no space, with `//` and anything after it for the web.
const parts: AddressParts = {
    escape: (text) =>
        encodeURIComponent(text).replace(
            /[!'()*]/g,
            (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
        ),
    scheme: (address) => /^([a-z][a-z0-9+.-]*):[^\s]*$/.exec(address)?.[1] ?? null,
};

function link(name: string, keyword: string, address: string): QuickLink {
    return { name, keyword, address };
}

const ALPHA = link('Invented Atlas', 'at', 'https://atlas.invalid/find?q=%s');
const BETA = link('Invented Café', 'ca', 'https://cafe.invalid/');
const GAMMA = link('Plain Notes', '', 'notes-app:open');
const LINKS = [ALPHA, BETA, GAMMA];

describe('parseEntries', () => {
    it('reads each entry of the setting', () => {
        expect(parseEntries([toEntry(ALPHA), toEntry(GAMMA)])).toEqual([ALPHA, GAMMA]);
    });

    it.each([
        ['not a list', null],
        ['an entry that is not a list', ['https://atlas.invalid/']],
        ['an entry of two fields', [['a', 'b']]],
        ['an entry with a number', [['a', 'b', 3]]],
    ])('throws for %s', (_case, value) => {
        expect(() => parseEntries(value)).toThrow('not a list of three texts');
    });
});

function problems(candidate: QuickLink, others: readonly QuickLink[] = LINKS) {
    return checkLink(candidate, others, parts);
}

const NEW = link('New Link', 'nl', 'https://new.invalid/?q=%s');

describe('checkLink', () => {
    it('accepts a link that holds every rule', () => {
        expect(problems(NEW)).toEqual({ name: null, keyword: null, address: null });
        expect(hasProblems(problems(NEW))).toBe(false);
    });

    it.each(['', '   '])('refuses the name "%s"', (name) => {
        expect(problems({ ...NEW, name }).name).toBe('empty');
        expect(hasProblems(problems({ ...NEW, name }))).toBe(true);
    });

    it('accepts an empty keyword, also beside a link without one', () => {
        expect(problems({ ...NEW, keyword: '' }).keyword).toBeNull();
    });

    it.each(['two words', ' nl', 'n\tl', 'n!l', '!nl', '\u0301'])(
        'refuses the keyword "%s"',
        (keyword) => {
            expect(problems({ ...NEW, keyword }).keyword).toBe('word');
            expect(hasProblems(problems({ ...NEW, keyword }))).toBe(true);
        },
    );

    it.each(['at', 'AT', 'ät'])('refuses the taken keyword "%s"', (keyword) => {
        expect(problems({ ...NEW, keyword }).keyword).toBe('taken');
    });

    it.each([
        'https://new.invalid/',
        'http://new.invalid/%s',
        'mailto:someone@example.invalid',
        'invented-app:open',
    ])('accepts the address %s', (address) => {
        expect(problems({ ...NEW, address }).address).toBeNull();
    });

    it.each([
        ['placeholder-twice', 'https://new.invalid/?a=%s&b=%s'],
        ['not-web', 'invented-app:%s'],
        ['not-web', 'ftp://new.invalid/%s'],
        ['not-web', 'new.invalid/%s'],
        ['not-web', '%s'],
        ['invalid', 'new.invalid'],
        ['invalid', ''],
        ['taken', 'https://cafe.invalid/'],
    ])('reports %s for "%s"', (problem, address) => {
        expect(problems({ ...NEW, address }).address).toBe(problem);
        expect(hasProblems(problems({ ...NEW, address }))).toBe(true);
    });

    it('needs a web address both with a word filled in and with nothing', () => {
        // Filled with nothing this is no address at all, filled with a word it is one.
        expect(problems({ ...NEW, address: 'https%s:x' }).address).toBe('not-web');
    });
});

describe('readLinks', () => {
    it('keeps the valid links in their order', () => {
        expect(readLinks(LINKS, parts)).toEqual({ links: LINKS, skipped: 0 });
    });

    it('skips and counts each invalid link', () => {
        const invalid = [
            link('', 'x', 'https://x.invalid/'),
            link('Spaced', 'a b', 'https://y.invalid/'),
            link('Nowhere', 'n', 'nowhere'),
        ];
        expect(readLinks([...invalid, ALPHA], parts)).toEqual({ links: [ALPHA], skipped: 3 });
    });

    it('keeps the first of two links that share a keyword or an address', () => {
        const sameKeyword = link('Second', 'AT', 'https://second.invalid/');
        const sameAddress = link('Third', 'th', ALPHA.address);
        const read = readLinks([ALPHA, sameKeyword, sameAddress], parts);
        expect(read).toEqual({ links: [ALPHA], skipped: 2 });
    });

    it('lets no invalid link hold a keyword', () => {
        const invalid = link('', 'at', 'https://x.invalid/');
        expect(readLinks([invalid, ALPHA], parts).links).toEqual([ALPHA]);
    });
});

describe('changeLinks', () => {
    it('adds a link at the end', () => {
        expect(changeLinks(LINKS, null, NEW)).toEqual([...LINKS, NEW]);
    });

    it('changes a link in its place', () => {
        expect(changeLinks(LINKS, { ...BETA }, NEW)).toEqual([ALPHA, NEW, GAMMA]);
    });

    it('removes a link', () => {
        expect(changeLinks(LINKS, { ...BETA }, null)).toEqual([ALPHA, GAMMA]);
    });

    it('adds the link when the one it changes is gone, and removes nothing', () => {
        expect(changeLinks([ALPHA], BETA, NEW)).toEqual([ALPHA, NEW]);
        expect(changeLinks([ALPHA], BETA, null)).toEqual([ALPHA]);
    });
});

describe('parsePrefixed', () => {
    it.each([
        ['!', '', ''],
        ['!w', 'w', ''],
        ['!w ', 'w', ''],
        ['!w lighthouse', 'w', 'lighthouse'],
        ['  !w   two  words  ', 'w', 'two  words'],
        ['! lighthouse', '', 'lighthouse'],
        ['!w\tlighthouse', 'w', 'lighthouse'],
        ['!!w x', '!w', 'x'],
    ])('reads "%s"', (query, keyword, text) => {
        expect(parsePrefixed(query)).toEqual({ keyword, text });
    });

    it.each(['', 'w lighthouse', 'a !w x', 'wow!'])('gives nothing for "%s"', (query) => {
        expect(parsePrefixed(query)).toBeNull();
    });
});

describe('searchLinkFor', () => {
    it('finds the link with the whole keyword, without case and accents', () => {
        expect(searchLinkFor('ÁT', LINKS)).toBe(ALPHA);
    });

    it.each([
        ['the start of a keyword', 'a'],
        ['a keyword no link has', 'zz'],
        ['an empty keyword', ''],
        ['a link whose address has no %s', 'ca'],
    ])('gives nothing for %s', (_case, keyword) => {
        expect(searchLinkFor(keyword, LINKS)).toBeNull();
    });
});

describe('linksByKeyword', () => {
    const zeta = link('Zeta', 'az', 'https://zeta.invalid/');

    it('lists the links whose keyword starts so, sorted by keyword', () => {
        expect(linksByKeyword('A', [zeta, BETA, ALPHA])).toEqual([ALPHA, zeta]);
    });

    it('lists every link with a keyword for an empty start', () => {
        expect(linksByKeyword('', [zeta, GAMMA, BETA, ALPHA])).toEqual([ALPHA, zeta, BETA]);
    });

    it('matches a keyword without accents', () => {
        expect(linksByKeyword('cá', LINKS)).toEqual([BETA]);
    });

    it('lists nothing for a start no keyword has', () => {
        expect(linksByKeyword('t', LINKS)).toEqual([]);
    });
});

describe('rankLinks', () => {
    it.each([
        ['plain', GAMMA, Tier.NamePrefix],
        ['notes', GAMMA, Tier.NameWordStart],
        ['lain', GAMMA, Tier.NameSubstring],
        ['cafe', BETA, Tier.NameWordStart],
    ])('matches "%s" by name', (query, expected, tier) => {
        expect(rankLinks(query, LINKS)).toEqual([{ link: expected, tier }]);
    });

    it('matches neither a keyword nor an address', () => {
        expect(rankLinks('ca.invalid', LINKS)).toEqual([]);
        expect(rankLinks('notes-app', LINKS)).toEqual([]);
    });

    it('sorts a tier by name', () => {
        expect(rankLinks('invented', [BETA, ALPHA]).map(({ link: found }) => found)).toEqual([
            ALPHA,
            BETA,
        ]);
    });

    it('matches nothing for an empty query', () => {
        expect(rankLinks('  ', LINKS)).toEqual([]);
    });
});

describe('linkAddress', () => {
    it('encodes the text in place of %s', () => {
        expect(linkAddress(ALPHA, 'b&c %s $& é', parts)).toBe(
            'https://atlas.invalid/find?q=b%26c%20%25s%20%24%26%20%C3%A9',
        );
    });

    it('puts nothing in place of %s for an empty text', () => {
        expect(linkAddress(ALPHA, '', parts)).toBe('https://atlas.invalid/find?q=');
    });

    it('leaves an address without %s as it is', () => {
        expect(linkAddress(BETA, 'anything', parts)).toBe(BETA.address);
    });
});

describe('linkSearchLabel', () => {
    it('puts the name and the text in', () => {
        expect(linkSearchLabel('Search %1$s for “%2$s”', 'Atlas', 'a tower')).toBe(
            'Search Atlas for “a tower”',
        );
    });

    it('follows a translation that turns the order around', () => {
        expect(linkSearchLabel('“%2$s” in %1$s', 'Atlas', 'tower')).toBe('“tower” in Atlas');
    });

    it('leaves $ and placeholders in a value as they are', () => {
        expect(linkSearchLabel('%1$s: %2$s', '$1 %2$s', "%1$s %s $& $'")).toBe(
            "$1 %2$s: %1$s %s $& $'",
        );
    });

    it('shows line breaks as spaces', () => {
        expect(linkSearchLabel('%1$s: %2$s', 'Atlas', ' one\ntwo ')).toBe('Atlas: one two');
    });
});

describe('restoreLink', () => {
    const without = [BETA, GAMMA];

    it('puts the link back where it was', () => {
        expect(restoreLink([ALPHA, GAMMA], LINKS, BETA, parts)).toEqual({
            kind: 'restore',
            links: LINKS,
            keywordDropped: false,
        });
    });

    it('drops a keyword that another link has by now', () => {
        const newer = link('Invented Newer', 'AT', 'https://newer.invalid/');
        expect(restoreLink([...without, newer], LINKS, ALPHA, parts)).toEqual({
            kind: 'restore',
            links: [{ ...ALPHA, keyword: '' }, ...without, newer],
            keywordDropped: true,
        });
    });

    it('leaves out a link whose address another link has by now', () => {
        const newer = link('Invented Newer', 'ne', ALPHA.address);
        expect(restoreLink([...without, newer], LINKS, ALPHA, parts)).toEqual({
            kind: 'address-taken',
        });
    });

    it('puts a link that was not in use back at the end', () => {
        const skipped = link('Invented Twin', 'at', 'https://twin.invalid/');
        expect(restoreLink(LINKS, [skipped, ...LINKS].reverse(), skipped, parts)).toEqual({
            kind: 'restore',
            links: [...LINKS, skipped],
            keywordDropped: false,
        });
    });
});
