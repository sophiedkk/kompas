import { describe, expect, it } from 'vitest';

import {
    cleanName,
    detailLine,
    lastSegment,
    parameters,
    searchWords,
    statementText,
    tildeFolder,
} from '../src/lib/file-search.js';

describe('searchWords', () => {
    it('keeps the first 8 words', () => {
        const terms = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
        expect(searchWords(terms)).toEqual(terms.slice(0, 8));
    });

    it('brings a full-width asterisk to NFKD', () => {
        expect(searchWords(['\uff0a'])).toEqual(['*']);
    });

    it('decomposes an accented letter', () => {
        expect(searchWords(['r\u00e9sum\u00e9'])).toEqual(['re\u0301sume\u0301']);
    });

    it('drops a word of combining marks only', () => {
        expect(searchWords(['\u0301', 'notes'])).toEqual(['notes']);
    });
});

describe('parameters', () => {
    it.each([
        ['*', '[*]'],
        ['?', '[?]'],
        ['[', '[[]'],
        ['a]', 'a]'],
    ])('binds %s as %s in the filter', (word, bound) => {
        expect(parameters([word])[0]).toEqual(['w0', bound]);
    });

    it('binds the first word again without brackets for the order', () => {
        expect(parameters(['a*', 'b'])).toEqual([
            ['w0', 'a[*]'],
            ['w1', 'b'],
            ['first', 'a*'],
        ]);
    });
});

describe('statementText', () => {
    it('filters once per word', () => {
        expect(statementText(3, 5).match(/FILTER\(CONTAINS/g)).toHaveLength(3);
    });

    it('folds both sides of a filter', () => {
        expect(statementText(1, 5)).toContain(
            'CONTAINS(tracker:unaccent(tracker:case-fold(?name)), tracker:unaccent(tracker:case-fold(~w0)))',
        );
    });

    it('orders names that start with the first word, then the newest, and limits the rows', () => {
        expect(statementText(1, 5)).toContain(
            'ORDER BY DESC(STRSTARTS(tracker:unaccent(tracker:case-fold(?name)), tracker:unaccent(tracker:case-fold(~first)))) DESC(?modified)\nLIMIT 5',
        );
    });

    it('asks only for available sources in the file system graph', () => {
        const text = statementText(1, 5);
        expect(text).toContain('GRAPH tracker:FileSystem');
        expect(text).toContain('?source tracker:available true');
    });
});

describe('cleanName', () => {
    it('writes a space for each line break and control character', () => {
        expect(cleanName('a\nb\tc\u2028d\u0085e')).toBe('a b c d e');
    });

    it('drops the characters that change text direction', () => {
        expect(cleanName('invoice\u202efdp.exe\u200f\u2066\u061c')).toBe('invoicefdp.exe');
    });
});

describe('tildeFolder', () => {
    it.each([
        ['/home/kim', '~'],
        ['/home/kim/Documents', '~/Documents'],
        ['/home/kimberly', '/home/kimberly'],
        ['/media/disk', '/media/disk'],
    ])('writes %s as %s', (folder, shown) => {
        expect(tildeFolder(folder, '/home/kim')).toBe(shown);
    });
});

describe('lastSegment', () => {
    it('takes the name from a parse name', () => {
        expect(lastSegment('file:///home/kim/a%FFb.txt')).toBe('a%FFb.txt');
    });
});

describe('detailLine', () => {
    it('isolates the folder and adds the date', () => {
        expect(detailLine('~/Documents', 'Yesterday')).toBe('\u2068~/Documents\u2069 · Yesterday');
    });

    it('shows no date without one', () => {
        expect(detailLine('~', null)).toBe('\u2068~\u2069');
    });

    it('cleans the folder before it isolates it', () => {
        expect(detailLine('~/a\u2069\nb', null)).toBe('\u2068~/a b\u2069');
    });
});
