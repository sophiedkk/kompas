import { describe, expect, it } from 'vitest';

import { popupScaleStyle } from '../src/lib/settings.js';

describe('popupScaleStyle', () => {
    it('sets the font size in em', () => {
        expect(popupScaleStyle(1.25)).toBe('font-size: 1.25em;');
    });

    it('falls back to the default size for a value that is not a positive number', () => {
        expect(popupScaleStyle(Number.NaN)).toBe('font-size: 1em;');
        expect(popupScaleStyle(0)).toBe('font-size: 1em;');
        expect(popupScaleStyle(Number.POSITIVE_INFINITY)).toBe('font-size: 1em;');
    });
});
