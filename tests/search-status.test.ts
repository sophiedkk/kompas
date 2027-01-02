import { describe, expect, it } from 'vitest';

import { heardLine, SETTLED, searching, showsNoResults } from '../src/lib/search-status.js';

describe('searching', () => {
    it('is true while the provider delay runs', () => {
        expect(searching({ starting: true, outcomes: [] })).toBe(true);
    });

    it('is true while one provider is pending', () => {
        expect(searching({ starting: false, outcomes: ['answered', 'pending'] })).toBe(true);
    });

    it('is false once every provider answered or failed', () => {
        expect(searching({ starting: false, outcomes: ['answered', 'failed'] })).toBe(false);
    });

    it('is false when no provider was asked', () => {
        expect(searching(SETTLED)).toBe(false);
    });
});

describe('showsNoResults', () => {
    it('hides the label while a provider is pending', () => {
        expect(
            showsNoResults('quokka', 0, { starting: false, outcomes: ['answered', 'pending'] }),
        ).toBe(false);
    });

    it('hides the label before the providers are asked', () => {
        expect(showsNoResults('quokka', 0, { starting: true, outcomes: [] })).toBe(false);
    });

    it('shows the label once every provider answered with nothing', () => {
        expect(
            showsNoResults('quokka', 0, { starting: false, outcomes: ['answered', 'answered'] }),
        ).toBe(true);
    });

    it('shows the label when a provider failed and the rest answered with nothing', () => {
        expect(
            showsNoResults('quokka', 0, { starting: false, outcomes: ['failed', 'answered'] }),
        ).toBe(true);
    });

    it('shows the label when no provider is enabled', () => {
        expect(showsNoResults('quokka', 0, SETTLED)).toBe(true);
    });

    it('hides the label when a late provider result arrived', () => {
        expect(
            showsNoResults('quokka', 1, { starting: false, outcomes: ['answered', 'answered'] }),
        ).toBe(false);
    });

    it('hides the label when an app or window matched while providers run', () => {
        expect(showsNoResults('quokka', 2, { starting: false, outcomes: ['pending'] })).toBe(false);
    });

    it('hides the label for an empty query', () => {
        expect(showsNoResults('', 0, SETTLED)).toBe(false);
    });

    it('hides the label for a query that folds to nothing', () => {
        expect(showsNoResults('   ', 0, SETTLED)).toBe(false);
    });

    it('hides the label for the empty state with no rows, as with empty-state nothing', () => {
        expect(showsNoResults('', 0, { starting: false, outcomes: ['answered'] })).toBe(false);
    });
});

describe('heardLine', () => {
    const pending = { starting: true, outcomes: [] };

    it('is the line that shows', () => {
        expect(heardLine(null, 'No results', SETTLED)).toBe('No results');
    });

    it('keeps the line while the providers of a new query are searched', () => {
        expect(heardLine('No results', null, pending)).toBe('No results');
    });

    it('forgets a line that went once the search settled', () => {
        expect(heardLine('No results', null, SETTLED)).toBe(null);
    });
});
