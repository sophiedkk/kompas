import { describe, expect, it } from 'vitest';

import {
    type AddressParts,
    isSearchTemplate,
    searchAddress,
    searchLabel,
} from '../src/lib/web-search.js';

// Stands in for GLib.Uri: a scheme, `//`, a host and no space, else no address.
const parts: AddressParts = {
    escape: (text) =>
        encodeURIComponent(text).replace(
            /[!'()*]/g,
            (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
        ),
    scheme: (address) => /^([a-z]+):\/\/[^\s]*$/.exec(address)?.[1] ?? null,
};

const FALLBACK = 'https://fallback.invalid/?q=%s';

function search(query: string, template: string): [string, number] {
    let refused = 0;
    const address = searchAddress({ query, template, fallback: FALLBACK }, parts, () => {
        refused += 1;
    });
    return [address, refused];
}

describe('isSearchTemplate', () => {
    it.each(['https://search.invalid/?q=%s', 'http://search.invalid/%s/results'])(
        'accepts %s',
        (template) => {
            expect(isSearchTemplate(template, parts)).toBe(true);
        },
    );

    it.each([
        ['no %s', 'https://search.invalid/?q='],
        ['%s twice', 'https://search.invalid/?q=%s&again=%s'],
        ['an ftp address', 'ftp://search.invalid/%s'],
        ['a file address', 'file:///tmp/%s'],
        ['text that is no address', 'search.invalid/?q=%s'],
        ['an empty value', ''],
    ])('refuses %s', (_case, template) => {
        expect(isSearchTemplate(template, parts)).toBe(false);
    });
});

describe('searchAddress', () => {
    it('puts the escaped query in place of %s', () => {
        expect(search('a b&c%d#é', 'https://search.invalid/?q=%s&x=1')).toEqual([
            'https://search.invalid/?q=a%20b%26c%25d%23%C3%A9&x=1',
            0,
        ]);
    });

    it('trims the query', () => {
        expect(search('  quokka ', 'https://search.invalid/?q=%s')).toEqual([
            'https://search.invalid/?q=quokka',
            0,
        ]);
    });

    it('keeps a %s that the query holds as text', () => {
        expect(search('%s', 'https://search.invalid/?q=%s')).toEqual([
            'https://search.invalid/?q=%25s',
            0,
        ]);
    });

    it('uses the default for an invalid template, and reports it once', () => {
        expect(search('a b', 'ftp://search.invalid/%s')).toEqual([
            'https://fallback.invalid/?q=a%20b',
            1,
        ]);
    });
});

describe('searchLabel', () => {
    it('puts the query into the sentence', () => {
        expect(searchLabel('Search for “%s”', 'quokka')).toBe('Search for “quokka”');
    });

    it('shows pasted line breaks as one line', () => {
        expect(searchLabel('“%s”', ' two\nlines\t here ')).toBe('“two lines here”');
    });

    it('shows a $ pattern as typed', () => {
        expect(searchLabel('“%s”', "$& $'")).toBe("“$& $'”");
    });
});
