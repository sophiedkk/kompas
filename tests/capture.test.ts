import { describe, expect, it } from 'vitest';

import { decideCapture, type KeyPress } from '../src/lib/capture.js';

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

    it('saves a function key without a modifier', () => {
        expect(
            decideCapture(
                press({ keyName: 'F9', character: '', modifiers: 'none', accelerator: 'F9' }),
            ),
        ).toEqual({ kind: 'set', accelerator: 'F9' });
    });
});
