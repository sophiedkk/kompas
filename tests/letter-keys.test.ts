import { describe, expect, it } from 'vitest';

import { letterMove } from '../src/lib/letter-keys.js';

describe('letterMove', () => {
    it.each([
        ['n', 57, 'down'],
        ['p', 33, 'up'],
        // Caps Lock
        ['N', 57, 'down'],
        ['P', 33, 'up'],
        // Dvorak puts N and P on the keys that have L and R on a US layout.
        ['n', 46, 'down'],
        ['p', 27, 'up'],
    ])('follows the letter %s at key code %i', (typed, code, move) => {
        expect(letterMove(typed, code)).toBe(move);
    });

    it.each([
        ['Russian', 'т', 'з'],
        ['Russian with Caps Lock', 'Т', 'З'],
        ['Greek', 'ν', 'π'],
        ['Hebrew', 'מ', 'פ'],
        ['Thai, where the N key gives a mark', 'ื', 'ย'],
    ])('takes the US places of N and P on a %s layout', (_layout, onN, onP) => {
        expect(letterMove(onN, 57)).toBe('down');
        expect(letterMove(onP, 33)).toBe('up');
    });

    it.each([
        ['another Latin letter at the US place of N', 'b', 57],
        ['another Latin letter at the US place of P', 'l', 33],
        ['a Latin letter with a mark', 'ñ', 57],
        ['punctuation', ';', 33],
        ['a key that types nothing', '\0', 57],
        ['a letter of another script elsewhere', 'т', 38],
    ])('ignores %s', (_what, typed, code) => {
        expect(letterMove(typed, code)).toBeNull();
    });
});
