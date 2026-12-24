import { describe, expect, it } from 'vitest';

import {
    describeOutcome,
    isTerminal,
    mayDispose,
    type Modifier,
    type PasteIo,
    type PasteKey,
    pasteSteps,
    sendPaste,
    showsCopiedMessage,
} from '../src/lib/paste.js';

describe('isTerminal', () => {
    it('finds TerminalEmulator among the categories', () => {
        expect(isTerminal('GNOME;GTK;System;TerminalEmulator;')).toBe(true);
    });

    it('finds TerminalEmulator as the last category without a semicolon', () => {
        expect(isTerminal('System;TerminalEmulator')).toBe(true);
    });

    it('is false for an app without the category', () => {
        expect(isTerminal('GNOME;GTK;Utility;')).toBe(false);
    });

    it('does not match part of a category', () => {
        expect(isTerminal('X-TerminalEmulatorTools;')).toBe(false);
    });

    it('is false without a Categories key', () => {
        expect(isTerminal(null)).toBe(false);
    });
});

function keys(terminal: boolean): string[] {
    return pasteSteps(terminal).map((step) => `${step.pressed ? '+' : '-'}${step.key}`);
}

describe('pasteSteps', () => {
    it('sends Ctrl+V outside a terminal', () => {
        expect(keys(false)).toEqual(['+control', '+v', '-v', '-control']);
    });

    it('sends Ctrl+Shift+V in a terminal', () => {
        expect(keys(true)).toEqual(['+control', '+shift', '+v', '-v', '-shift', '-control']);
    });

    it('waits after each modifier and never after v', () => {
        const waits = pasteSteps(true).map((step) => step.wait);
        expect(waits).toEqual(['control', 'shift', null, null, 'shift', 'control']);
    });

    it('ends with the Ctrl release, whose effect only it can cause', () => {
        expect(pasteSteps(true).at(-1)).toEqual({
            key: 'control',
            pressed: false,
            wait: 'control',
        });
    });
});

interface FakeIo extends PasteIo {
    readonly log: string[];
}

function fakeIo(focus: boolean, failWait: string | null = null): FakeIo {
    const log: string[] = [];
    return {
        log,
        waitForFocus: () => Promise.resolve(focus),
        send(key: PasteKey, pressed: boolean) {
            log.push(`${pressed ? '+' : '-'}${key}`);
        },
        waitForModifier(modifier: Modifier, down: boolean) {
            const wait = `${modifier} ${down ? 'down' : 'up'}`;
            log.push(`wait ${wait}`);
            return Promise.resolve(wait !== failWait);
        },
    };
}

describe('sendPaste', () => {
    it('sends every key with its waits when each wait succeeds', async () => {
        const io = fakeIo(true);
        await expect(sendPaste(pasteSteps(false), io)).resolves.toEqual({ kind: 'pasted' });
        expect(io.log).toEqual([
            '+control',
            'wait control down',
            '+v',
            '-v',
            '-control',
            'wait control up',
        ]);
    });

    it('sends nothing when the focus does not come back', async () => {
        const io = fakeIo(false);
        await expect(sendPaste(pasteSteps(false), io)).resolves.toEqual({ kind: 'no-focus' });
        expect(io.log).toEqual([]);
    });

    it('releases Ctrl and stops when Ctrl does not show', async () => {
        const io = fakeIo(true, 'control down');
        await expect(sendPaste(pasteSteps(false), io)).resolves.toEqual({
            kind: 'stuck',
            modifier: 'control',
            down: true,
        });
        expect(io.log).toEqual(['+control', 'wait control down', '-control']);
    });

    it('releases Ctrl and Shift, last pressed first, when Shift does not show', async () => {
        const io = fakeIo(true, 'shift down');
        await sendPaste(pasteSteps(true), io);
        expect(io.log.slice(-2)).toEqual(['-shift', '-control']);
    });

    it('releases Ctrl without waiting when Shift does not clear', async () => {
        const io = fakeIo(true, 'shift up');
        await expect(sendPaste(pasteSteps(true), io)).resolves.toEqual({
            kind: 'stuck',
            modifier: 'shift',
            down: false,
        });
        expect(io.log.slice(-3)).toEqual(['-shift', 'wait shift up', '-control']);
    });

    it('reports a Ctrl that does not clear after its release', async () => {
        const io = fakeIo(true, 'control up');
        await expect(sendPaste(pasteSteps(false), io)).resolves.toEqual({
            kind: 'stuck',
            modifier: 'control',
            down: false,
        });
        expect(io.log.at(-1)).toBe('wait control up');
    });
});

describe('sendPaste with mayPress', () => {
    function refusing(after: number): FakeIo {
        const io = fakeIo(true);
        let asked = 0;
        return Object.assign(io, { mayPress: () => asked++ < after });
    }

    it('sends nothing when the first press is refused', async () => {
        const io = refusing(0);
        await expect(sendPaste(pasteSteps(false), io)).resolves.toEqual({
            kind: 'wrong-mode',
            sent: false,
        });
        expect(io.log).toEqual([]);
    });

    it('releases the held key when a later press is refused', async () => {
        const io = refusing(1);
        await expect(sendPaste(pasteSteps(false), io)).resolves.toEqual({
            kind: 'wrong-mode',
            sent: true,
        });
        expect(io.log).toEqual(['+control', 'wait control down', '-control']);
    });

    it('asks no permission for a release', async () => {
        const io = refusing(2);
        await expect(sendPaste(pasteSteps(false), io)).resolves.toEqual({ kind: 'pasted' });
    });

    it('keeps the device only when keys went out', () => {
        expect(mayDispose({ kind: 'wrong-mode', sent: false })).toBe(true);
        expect(mayDispose({ kind: 'wrong-mode', sent: true })).toBe(false);
        expect(mayDispose({ kind: 'modifiers-held', limitMs: 1000 })).toBe(true);
    });

    it('shows the message and logs a line that names no text', () => {
        const held = { kind: 'modifiers-held', limitMs: 1000 } as const;
        const mode = { kind: 'wrong-mode', sent: false } as const;
        expect([held, mode].map(showsCopiedMessage)).toEqual([true, true]);
        expect(describeOutcome(held, 250)).toContain('1000 ms');
        expect(describeOutcome(mode, 250)).toContain('normal mode');
    });
});

describe('mayDispose', () => {
    it('disposes after a paste', () => {
        expect(mayDispose({ kind: 'pasted' })).toBe(true);
    });

    it('disposes when no key was sent', () => {
        expect(mayDispose({ kind: 'no-focus' })).toBe(true);
    });

    it('keeps the device after a wait ran out', () => {
        expect(mayDispose({ kind: 'stuck', modifier: 'control', down: false })).toBe(false);
    });
});

describe('showsCopiedMessage', () => {
    it('shows nothing after a paste', () => {
        expect(showsCopiedMessage({ kind: 'pasted' })).toBe(false);
    });

    it('shows the message when the virtual keyboard could not be created', () => {
        expect(showsCopiedMessage({ kind: 'no-device' })).toBe(true);
    });

    it('shows the message when no window had the focus', () => {
        expect(showsCopiedMessage({ kind: 'no-window' })).toBe(true);
    });

    it('shows the message when the seat had no keyboard of its own', () => {
        expect(showsCopiedMessage({ kind: 'no-keyboard' })).toBe(true);
    });

    it('shows the message when the focus did not come back', () => {
        expect(showsCopiedMessage({ kind: 'no-focus' })).toBe(true);
    });

    it('shows nothing when a modifier wait stopped the paste', () => {
        expect(showsCopiedMessage({ kind: 'stuck', modifier: 'shift', down: true })).toBe(false);
    });
});

describe('describeOutcome', () => {
    it('logs nothing for a paste', () => {
        expect(describeOutcome({ kind: 'pasted' }, 250)).toBeNull();
    });

    it('names the missing virtual keyboard', () => {
        expect(describeOutcome({ kind: 'no-device' }, 250)).toContain('no virtual keyboard');
    });

    it('names a popup opened without a focus window', () => {
        expect(describeOutcome({ kind: 'no-window' }, 250)).toContain('no window had the focus');
    });

    it('names a seat that had no keyboard of its own', () => {
        expect(describeOutcome({ kind: 'no-keyboard' }, 250)).toContain('no keyboard of its own');
    });

    it('lets a device go that sent nothing for a seat without a keyboard', () => {
        expect(mayDispose({ kind: 'no-keyboard' })).toBe(true);
    });

    it('names the focus wait and its limit', () => {
        expect(describeOutcome({ kind: 'no-focus' }, 250)).toContain('within 250 ms');
    });

    it('names the modifier that did not clear', () => {
        expect(describeOutcome({ kind: 'stuck', modifier: 'control', down: false }, 250)).toContain(
            'Ctrl did not clear',
        );
    });
});

describe('an image and a terminal', () => {
    it('says on screen that the image was copied', () => {
        expect(showsCopiedMessage({ kind: 'image-terminal' })).toBe(true);
    });

    it('logs why nothing was pasted', () => {
        expect(describeOutcome({ kind: 'image-terminal' }, 250)).toContain('takes no image');
    });
});
