import { describe, expect, it } from 'vitest';

import { isRecord } from '../src/lib/narrow.js';

describe('isRecord', () => {
    it('accepts a plain object', () => {
        expect(isRecord({ a: 1 })).toBe(true);
    });

    it('rejects an array', () => {
        expect(isRecord([1])).toBe(false);
    });

    it('rejects null', () => {
        expect(isRecord(null)).toBe(false);
    });

    it('rejects a string and a number', () => {
        expect(isRecord('a')).toBe(false);
        expect(isRecord(1)).toBe(false);
    });
});
