import { describe, expect, it } from 'vitest';

import { canSaveAsSnippet, matchesWords, searchWords, snippetName } from '../src/lib/clip-view.js';
import { TEXT_LIMIT_BYTES } from '../src/lib/snippets.js';

const IMAGE_WORDS = ['image', 'afbeelding'];

function text(search: string) {
    return { kind: 'text' as const, search };
}

const IMAGE = { kind: 'image' as const, search: '' };

describe('searchWords', () => {
    it('folds the words and drops the space around them', () => {
        expect(searchWords('  Caf\u00e9   NOTE\t')).toEqual(['cafe', 'note']);
    });

    it('gives no word for a blank query', () => {
        expect(searchWords('   ')).toEqual([]);
    });
});

describe('matchesWords', () => {
    it('keeps a text that holds every word, in any order', () => {
        expect(matchesWords(text('invented lighthouse note'), ['note', 'light'], [])).toBe(true);
    });

    it('drops a text that lacks one of the words', () => {
        expect(matchesWords(text('invented lighthouse note'), ['note', 'harbour'], [])).toBe(false);
    });

    it('keeps every item without a word', () => {
        expect([text('a'), IMAGE].every((item) => matchesWords(item, [], IMAGE_WORDS))).toBe(true);
    });

    it.each(['image', 'ima', 'afbeelding'])('keeps an image for %s', (word) => {
        expect(matchesWords(IMAGE, [word], IMAGE_WORDS)).toBe(true);
    });

    it('drops an image for a word that is not its name', () => {
        expect(matchesWords(IMAGE, ['image', 'note'], IMAGE_WORDS)).toBe(false);
    });

    it('does not take the word image for a text that lacks it', () => {
        expect(matchesWords(text('invented'), ['image'], IMAGE_WORDS)).toBe(false);
    });
});

describe('canSaveAsSnippet', () => {
    it('takes a text of the limit of a snippet', () => {
        expect(canSaveAsSnippet('x'.repeat(TEXT_LIMIT_BYTES))).toBe(true);
    });

    it('refuses a text over the limit of a snippet', () => {
        expect(canSaveAsSnippet('x'.repeat(TEXT_LIMIT_BYTES + 1))).toBe(false);
    });

    it('refuses a text with a NUL, which the setting cannot hold', () => {
        expect(canSaveAsSnippet('invented\0text')).toBe(false);
    });
});

describe('snippetName', () => {
    it('is the first line with content', () => {
        expect(snippetName('\n  \nInvented heading\nsecond', 'Text')).toBe('Invented heading');
    });

    it('is the fallback for a text whose lines show nothing', () => {
        expect(snippetName('\u202e\n\u2066', 'Text')).toBe('Text');
    });
});
