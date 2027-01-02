import { describe, expect, it } from 'vitest';

import { ItemCache } from '../src/lib/item-cache.js';

const make = (name: string) => (): { name: string } => ({ name });

describe('ItemCache', () => {
    it('keeps the object while the key stays the same', () => {
        const cache = new ItemCache<string, { name: string }>();
        const first = cache.get('a', '1', make('first'));
        expect(cache.get('a', '1', make('second'))).toBe(first);
    });

    it('makes a new object when the key changes', () => {
        const cache = new ItemCache<string, { name: string }>();
        cache.get('a', '1', make('first'));
        const second = cache.get('a', '2', make('second'));
        expect(second.name).toBe('second');
        expect(cache.get('a', '2', make('third'))).toBe(second);
    });

    it('keeps one object per slot', () => {
        const cache = new ItemCache<string, { name: string }>();
        const a = cache.get('a', '1', make('a'));
        expect(cache.get('b', '1', make('b')).name).toBe('b');
        expect(cache.get('a', '1', make('other'))).toBe(a);
    });

    it('drops the slots it is not asked to retain', () => {
        const cache = new ItemCache<string, { name: string }>();
        const kept = cache.get('a', '1', make('a'));
        cache.get('b', '1', make('b'));
        cache.retain(new Set(['a']));
        expect(cache.get('a', '1', make('new a'))).toBe(kept);
        expect(cache.get('b', '1', make('new b')).name).toBe('new b');
    });

    it('drops everything on clear', () => {
        const cache = new ItemCache<string, { name: string }>();
        cache.get('a', '1', make('a'));
        cache.clear();
        expect(cache.get('a', '1', make('new a')).name).toBe('new a');
    });

    it('keeps nothing when making the object fails', () => {
        const cache = new ItemCache<string, { name: string }>();
        cache.get('a', '1', make('a'));
        expect(() =>
            cache.get('a', '2', () => {
                throw new Error('invented failure');
            }),
        ).toThrow('invented failure');
        expect(cache.get('a', '2', make('later')).name).toBe('later');
    });
});
