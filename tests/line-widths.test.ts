import { describe, expect, it } from 'vitest';

import { lineWidths } from '../src/lib/line-widths.js';

describe('lineWidths', () => {
    const natural = { name: 100, description: 300 };

    it('gives both their own width when the line has room', () => {
        expect(lineWidths(500, 10, natural)).toEqual({ name: 100, description: 300 });
    });

    it('cuts the description off before the name', () => {
        expect(lineWidths(200, 10, natural)).toEqual({ name: 100, description: 90 });
    });

    it('leaves the description nothing once the name fills the line', () => {
        expect(lineWidths(100, 10, natural)).toEqual({ name: 100, description: 0 });
    });

    it('cuts the name off only when it fills the line alone', () => {
        expect(lineWidths(60, 10, natural)).toEqual({ name: 60, description: 0 });
    });

    it('gives nothing to a line without width', () => {
        expect(lineWidths(-5, 10, natural)).toEqual({ name: 0, description: 0 });
    });
});
