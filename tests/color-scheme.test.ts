import { describe, expect, it } from 'vitest';

import {
    COLOR_SCHEME_KEY,
    colorSchemeFor,
    stateOfColorScheme,
    writeColorScheme,
} from '../src/lib/color-scheme.js';

function store(writable: boolean, accepts = true) {
    const written: [string, string][] = [];
    return {
        written,
        isWritable: () => writable,
        setString(key: string, value: string): boolean {
            written.push([key, value]);
            return accepts;
        },
    };
}

describe('colorSchemeFor', () => {
    it('writes prefer-dark to turn dark style on', () => {
        expect(colorSchemeFor('turn-on')).toBe('prefer-dark');
    });

    it('writes default to turn dark style off', () => {
        expect(colorSchemeFor('turn-off')).toBe('default');
    });
});

describe('stateOfColorScheme', () => {
    it('is on for prefer-dark', () => {
        expect(stateOfColorScheme('prefer-dark')).toBe('on');
    });

    it('is off for default', () => {
        expect(stateOfColorScheme('default')).toBe('off');
    });

    it('is off for prefer-light', () => {
        expect(stateOfColorScheme('prefer-light')).toBe('off');
    });

    it('is off for a value this code does not know', () => {
        expect(stateOfColorScheme('invented-scheme')).toBe('off');
    });
});

describe('writeColorScheme', () => {
    it('writes the value of the action to color-scheme', () => {
        const target = store(true);
        expect(writeColorScheme(target, 'turn-on')).toBe(true);
        expect(target.written).toEqual([[COLOR_SCHEME_KEY, 'prefer-dark']]);
    });

    it('writes the value again when the state already matches', () => {
        const target = store(true);
        writeColorScheme(target, 'turn-on');
        writeColorScheme(target, 'turn-on');
        expect(target.written).toEqual([
            [COLOR_SCHEME_KEY, 'prefer-dark'],
            [COLOR_SCHEME_KEY, 'prefer-dark'],
        ]);
    });

    it('fails and writes nothing when the key is locked', () => {
        const target = store(false);
        expect(writeColorScheme(target, 'turn-off')).toBe(false);
        expect(target.written).toEqual([]);
    });

    it('fails when the settings refuse the value', () => {
        expect(writeColorScheme(store(true, false), 'turn-off')).toBe(false);
    });
});
