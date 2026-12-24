import { describe, expect, it } from 'vitest';

import { changeList, insertAt } from '../src/lib/list-change.js';

const same = (a: string, b: string): boolean => a === b;

describe('changeList', () => {
    it('adds at the end without an original', () => {
        expect(changeList(['a'], null, 'b', same)).toEqual(['a', 'b']);
    });

    it('replaces the original in place', () => {
        expect(changeList(['a', 'b', 'c'], 'b', 'x', same)).toEqual(['a', 'x', 'c']);
    });

    it('removes the original', () => {
        expect(changeList(['a', 'b'], 'a', null, same)).toEqual(['b']);
    });

    it('adds the next item when the original is gone', () => {
        expect(changeList(['a'], 'z', 'x', same)).toEqual(['a', 'x']);
    });

    it('changes nothing when a removed item is gone', () => {
        expect(changeList(['a'], 'z', null, same)).toEqual(['a']);
    });
});

describe('insertAt', () => {
    it('puts the item back where it was', () => {
        expect(insertAt(['a', 'c'], 1, 'b')).toEqual(['a', 'b', 'c']);
    });

    it('puts it at the end of a list that got shorter', () => {
        expect(insertAt(['a'], 5, 'b')).toEqual(['a', 'b']);
    });

    it('puts it first for an item that was not found', () => {
        expect(insertAt(['a'], -1, 'b')).toEqual(['b', 'a']);
    });
});
