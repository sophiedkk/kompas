import { describe, expect, it } from 'vitest';

import {
    acceptsAccelerator,
    decideCapture,
    heldModifierBits,
    heldModifiers,
    type KeyPress,
    keyCharacter,
    movesInDialog,
    type ModifierMasks,
    translationState,
    unmodifiedKeyval,
    unshiftTab,
} from '../src/lib/capture.js';

const SUPER_SLASH: KeyPress = {
    isModifier: false,
    keyName: 'slash',
    character: '/',
    modifiers: 'other',
    valid: true,
    accelerator: '<Super>slash',
};

function press(changes: Partial<KeyPress>): KeyPress {
    return { ...SUPER_SLASH, ...changes };
}

describe('decideCapture', () => {
    it('saves a valid accelerator with a modifier', () => {
        expect(decideCapture(SUPER_SLASH)).toEqual({ kind: 'set', accelerator: '<Super>slash' });
    });

    it('waits while only a modifier is down', () => {
        expect(
            decideCapture(press({ isModifier: true, keyName: 'Super_L', valid: false })),
        ).toEqual({ kind: 'wait' });
    });

    it('cancels on a bare Escape', () => {
        expect(
            decideCapture(press({ keyName: 'Escape', modifiers: 'none', accelerator: 'Escape' })),
        ).toEqual({ kind: 'cancel' });
    });

    it('removes the shortcut on a bare BackSpace', () => {
        expect(
            decideCapture(
                press({ keyName: 'BackSpace', modifiers: 'none', accelerator: 'BackSpace' }),
            ),
        ).toEqual({ kind: 'clear' });
    });

    it('saves Escape with a modifier', () => {
        expect(
            decideCapture(
                press({ keyName: 'Escape', character: '', accelerator: '<Super>Escape' }),
            ),
        ).toEqual({ kind: 'set', accelerator: '<Super>Escape' });
    });

    it('refuses what GTK calls an invalid accelerator', () => {
        expect(decideCapture(press({ valid: false }))).toEqual({
            kind: 'refuse',
            reason: 'invalid',
        });
    });

    it('refuses an accelerator the normaliser cannot read', () => {
        expect(decideCapture(press({ accelerator: '' }))).toEqual({
            kind: 'refuse',
            reason: 'invalid',
        });
    });

    it('refuses a letter without a modifier', () => {
        expect(
            decideCapture(
                press({ keyName: 'k', character: 'k', modifiers: 'none', accelerator: 'k' }),
            ),
        ).toEqual({ kind: 'refuse', reason: 'needs-modifier' });
    });

    it('refuses a digit with Shift alone', () => {
        expect(
            decideCapture(
                press({
                    keyName: '1',
                    character: '1',
                    modifiers: 'shift',
                    accelerator: '<Shift>1',
                }),
            ),
        ).toEqual({ kind: 'refuse', reason: 'needs-modifier' });
    });

    it('refuses a letter of another script without a modifier', () => {
        expect(
            decideCapture(
                press({
                    keyName: 'Cyrillic_ka',
                    character: 'к',
                    modifiers: 'none',
                    accelerator: 'Cyrillic_ka',
                }),
            ),
        ).toEqual({ kind: 'refuse', reason: 'needs-modifier' });
    });

    it('refuses a bare space and saves Shift with space', () => {
        expect(
            decideCapture(
                press({
                    keyName: 'space',
                    character: ' ',
                    modifiers: 'none',
                    accelerator: 'space',
                }),
            ),
        ).toEqual({ kind: 'refuse', reason: 'needs-modifier' });
        expect(
            decideCapture(
                press({
                    keyName: 'space',
                    character: ' ',
                    modifiers: 'shift',
                    accelerator: '<Shift>space',
                }),
            ),
        ).toEqual({ kind: 'set', accelerator: '<Shift>space' });
    });

    const GNOME_REFUSES = [
        'Home',
        'Left',
        'Up',
        'Right',
        'Down',
        'Page_Up',
        'Page_Down',
        'End',
        'Tab',
        'KP_Enter',
        'Return',
        'Mode_switch',
        'Arabic_switch',
    ];

    it.each(GNOME_REFUSES)('refuses %s without a modifier and with Shift alone', (keyName) => {
        for (const modifiers of ['none', 'shift'] as const) {
            expect(
                decideCapture(press({ keyName, character: '', modifiers, accelerator: keyName })),
            ).toEqual({ kind: 'refuse', reason: 'needs-modifier' });
        }
    });

    it.each(GNOME_REFUSES)('saves %s with another modifier', (keyName) => {
        const accelerator = `<Super>${keyName}`;
        expect(decideCapture(press({ keyName, character: '', accelerator }))).toEqual({
            kind: 'set',
            accelerator,
        });
    });

    it('saves a function key without a modifier', () => {
        expect(
            decideCapture(
                press({ keyName: 'F9', character: '', modifiers: 'none', accelerator: 'F9' }),
            ),
        ).toEqual({ kind: 'set', accelerator: 'F9' });
    });
});

// The bits of Gdk.ModifierType in GTK 4, and GTK's default mask without Shift.
const SHIFT = 1 << 0;
const LOCK = 1 << 1;
const CONTROL = 1 << 2;
const ALT = 1 << 3;
const SUPER = 1 << 26;
const OUTSIDE = 1 << 5;
const MASKS: ModifierMasks = { shift: SHIFT, lock: LOCK, defaults: CONTROL | ALT | SUPER };

const TAB = 0xff09;
const ISO_LEFT_TAB = 0xfe20;
const KEY_A = 0x061;

describe('heldModifierBits', () => {
    it('keeps the default modifiers', () => {
        expect(heldModifierBits(SUPER | CONTROL, MASKS)).toBe(SUPER | CONTROL);
    });

    it('counts Shift as a modifier', () => {
        expect(heldModifierBits(SHIFT | ALT, MASKS)).toBe(SHIFT | ALT);
    });

    it('drops Caps Lock', () => {
        expect(heldModifierBits(LOCK | SUPER, MASKS)).toBe(SUPER);
    });

    it('drops a modifier outside the default mask', () => {
        expect(heldModifierBits(OUTSIDE | CONTROL, MASKS)).toBe(CONTROL);
    });
});

describe('translationState', () => {
    it('leaves out the modifiers the shortcut saves', () => {
        expect(translationState(SHIFT | SUPER | LOCK | OUTSIDE, MASKS)).toBe(LOCK | OUTSIDE);
    });
});

describe('heldModifiers', () => {
    it('reads no bits as none', () => {
        expect(heldModifiers(0, MASKS)).toBe('none');
    });

    it('reads Shift alone as shift', () => {
        expect(heldModifiers(SHIFT, MASKS)).toBe('shift');
    });

    it('reads Shift with another modifier as other', () => {
        expect(heldModifiers(SHIFT | CONTROL, MASKS)).toBe('other');
    });
});

describe('unmodifiedKeyval', () => {
    it('takes the keyval GDK found for the keycode', () => {
        expect(unmodifiedKeyval(true, KEY_A, 0x041)).toBe(KEY_A);
    });

    it('keeps the pressed keyval when GDK finds none', () => {
        expect(unmodifiedKeyval(false, 0, 0x041)).toBe(0x041);
    });
});

describe('unshiftTab', () => {
    it('reads ISO_Left_Tab as Tab', () => {
        expect(unshiftTab(ISO_LEFT_TAB)).toBe(TAB);
    });

    it('leaves any other keyval as it is', () => {
        expect(unshiftTab(KEY_A)).toBe(KEY_A);
    });
});

describe('acceptsAccelerator', () => {
    it('follows GTK for a key it calls valid', () => {
        expect(acceptsAccelerator(true, KEY_A, CONTROL)).toBe(true);
    });

    it('follows GTK for a key it refuses', () => {
        expect(acceptsAccelerator(false, KEY_A, CONTROL)).toBe(false);
    });

    it('accepts Tab under a modifier', () => {
        expect(acceptsAccelerator(false, TAB, SUPER)).toBe(true);
    });

    it('refuses Tab without a modifier', () => {
        expect(acceptsAccelerator(false, TAB, 0)).toBe(false);
    });
});

describe('keyCharacter', () => {
    it('gives no character for code 0', () => {
        expect(keyCharacter(0)).toBe('');
    });

    it('gives the character for a code point', () => {
        expect(keyCharacter(0x43a)).toBe('к');
    });
});

describe('movesInDialog', () => {
    const press = (keyName: string, modifiers: 'none' | 'shift' | 'other', isModifier = false) => ({
        isModifier,
        keyName,
        character: '',
        modifiers,
        valid: true,
        accelerator: '',
    });

    it.each(['Tab', 'Return', 'KP_Enter', 'space'])('leaves a bare %s to the dialog', (keyName) => {
        expect(movesInDialog(press(keyName, 'none'))).toBe(true);
    });

    it('leaves Shift+Tab to the dialog', () => {
        expect(movesInDialog(press('Tab', 'shift'))).toBe(true);
    });

    it('captures Return under a modifier and any other key', () => {
        expect(movesInDialog(press('Return', 'other'))).toBe(false);
        expect(movesInDialog(press('Tab', 'other'))).toBe(false);
        expect(movesInDialog(press('j', 'none'))).toBe(false);
        expect(movesInDialog(press('Tab', 'none', true))).toBe(false);
    });
});
