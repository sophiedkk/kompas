import { describe, expect, it } from 'vitest';

import { popupSize } from '../src/lib/size.js';

describe('popupSize', () => {
    it('gives the box its width in em', () => {
        expect(popupSize(55, 8).widthEm).toBe(55);
    });

    it('fits the default 8 rows in the list', () => {
        expect(popupSize(40, 8).list).toBe('max-height: 30em;');
    });

    it('fits a fractional height for an odd number of rows', () => {
        expect(popupSize(40, 5).list).toBe('max-height: 18.75em;');
    });
});
