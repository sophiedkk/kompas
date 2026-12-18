import { describe, expect, it } from 'vitest';

import { moveSelection } from '../src/lib/selection.js';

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
