import { describe, expect, it } from 'vitest';

import { keepSelection, moveSelection } from '../src/lib/selection.js';

describe('moveSelection', () => {
    it('moves down one row', () => {
        expect(moveSelection(0, 1, 3)).toBe(1);
    });

    it('moves up one row', () => {
        expect(moveSelection(2, -1, 3)).toBe(1);
    });

    it('stops at the last row', () => {
        expect(moveSelection(2, 1, 3)).toBe(2);
    });

    it('stops at the first row', () => {
        expect(moveSelection(0, -1, 3)).toBe(0);
    });

    it('returns -1 for an empty list', () => {
        expect(moveSelection(0, 1, 0)).toBe(-1);
    });

    it('moves to the first row from no selection', () => {
        expect(moveSelection(-1, 1, 3)).toBe(0);
    });

    it('clamps a selection beyond a shrunken list', () => {
        expect(moveSelection(7, 0, 3)).toBe(2);
    });
});

describe('keepSelection', () => {
    it('keeps the selected result when it is still listed', () => {
        expect(keepSelection('b', ['x', 'a', 'b'])).toBe(2);
    });

    it('selects the first row when the selected result is gone', () => {
        expect(keepSelection('gone', ['a', 'b'])).toBe(0);
    });

    it('selects the first row when nothing was selected', () => {
        expect(keepSelection(null, ['a', 'b'])).toBe(0);
    });

    it('selects nothing in an empty list', () => {
        expect(keepSelection('a', [])).toBe(-1);
    });
});
