import { describe, expect, it } from 'vitest';

import { acceleratorLabel, type Keys } from '../src/lib/key-label.js';

// The keysym values of X11's keysymdef.h, and the code point of each.
const KEYVALS: Record<string, [number, number]> = {
    slash: [0x2f, 0x2f],
    k: [0x6b, 0x6b],
    space: [0x20, 0x20],
    backslash: [0x5c, 0x5c],
    ssharp: [0xdf, 0xdf],
    F12: [0xffc9, 0],
    Return: [0xff0d, 13],
    Page_Up: [0xff55, 0],
    KP_1: [0xffb1, 0x31],
    AudioPlay: [0x1008ff14, 0],
};

const KEYS: Keys = {
    keyval: (name) => KEYVALS[name]?.[0] ?? null,
    unicode: (keyval) => Object.values(KEYVALS).find(([value]) => value === keyval)?.[1] ?? 0,
};

const DUTCH: Record<string, string> = { Space: 'Spatiebalk', Return: 'Enter', KP: 'Num' };
const english = (msgid: string): string => msgid;
const dutch = (msgid: string): string => DUTCH[msgid] ?? msgid;

describe('acceleratorLabel', () => {
    it.each([
        ['<Super>slash', 'Super+/'],
        ['<Super>k', 'Super+K'],
        ['<Super>K', 'Super+K'],
        ['<Super>space', 'Super+Space'],
        ['<Super>backslash', 'Super+Backslash'],
        ['<Super>ssharp', 'Super+ß'],
        ['<Super>F12', 'Super+F12'],
        ['<Super>Page_Up', 'Super+Page Up'],
        ['<Super>XF86AudioPlay', 'Super+AudioPlay'],
        ['<Super>Above_Tab', 'Super+Above Tab'],
        ['<Super>KP_1', 'Super+KP 1'],
        ['<Super>U0142', 'Super+Ł'],
        ['F12', 'F12'],
    ])('names %s', (accelerator, label) => {
        expect(acceleratorLabel(accelerator, KEYS, english)).toBe(label);
    });

    it('puts the modifiers in the order GTK does', () => {
        const all = '<Meta><Hyper><Super><Alt><Primary><Shift>k';
        expect(acceleratorLabel(all, KEYS, english)).toBe('Shift+Ctrl+Alt+Super+Hyper+Meta+K');
    });

    it('takes the names of keys and modifiers from the translation', () => {
        expect(acceleratorLabel('<Super>space', KEYS, dutch)).toBe('Super+Spatiebalk');
        expect(acceleratorLabel('<Super>Return', KEYS, dutch)).toBe('Super+Enter');
        expect(acceleratorLabel('<Super>KP_1', KEYS, dutch)).toBe('Super+Num 1');
    });

    it.each(['', 'disabled', '<Super>', '<Bogus>k', '<Super'])(
        'returns null for %j, which names no keystroke',
        (accelerator) => {
            expect(acceleratorLabel(accelerator, KEYS, english)).toBeNull();
        },
    );
});
