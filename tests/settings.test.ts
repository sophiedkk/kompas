import { describe, expect, it } from 'vitest';

import { integerRange } from '../src/lib/settings.js';

describe('integerRange', () => {
    it('returns the bounds of an integer range', () => {
        expect(integerRange('list-rows', [4, 20])).toEqual([4, 20]);
    });

    it('throws for a key whose range is not two numbers', () => {
        expect(() => integerRange('empty-state', ['recent', 'pinned'])).toThrow(
            'key empty-state has no integer range',
        );
    });

    it('throws for a range that is not a list', () => {
        expect(() => integerRange('popup-width', null)).toThrow(
            'key popup-width has no integer range',
        );
    });
});
