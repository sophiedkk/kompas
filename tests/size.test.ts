import { describe, expect, it } from 'vitest';

import { listRoom, passesRoom, popupSize } from '../src/lib/size.js';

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

describe('listRoom', () => {
    const place = { bottom: 800, top: 133, around: 87, emPx: 20 };

    it('is what lies below the entry, less 1em', () => {
        expect(listRoom(place)).toBe(560);
    });

    it('keeps one unit when the monitor has room for nothing more', () => {
        expect(listRoom({ ...place, bottom: 200 })).toBe(75);
    });
});

describe('passesRoom', () => {
    it('is false while the rows fit', () => {
        expect(passesRoom(8, 20, 600)).toBe(false);
    });

    it('is true once they are taller', () => {
        expect(passesRoom(20, 20, 560)).toBe(true);
    });
});
