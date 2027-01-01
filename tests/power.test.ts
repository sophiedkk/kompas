import { describe, expect, it } from 'vitest';

import { actionsFor, hasOtherActions, recordsPick } from '../src/lib/actions.js';
import { secondLineOf } from '../src/lib/commands.js';
import { asksFirst, canIsListed, type PowerId, powerNote } from '../src/lib/power.js';

describe('canIsListed', () => {
    it.each([1, 2, 3])('lists a command whose Can call answers %i', (availability) => {
        expect(canIsListed(availability)).toBe(true);
    });

    it('does not list an unavailable action', () => {
        expect(canIsListed(0)).toBe(false);
    });

    it('does not list before an answer or after a failed call', () => {
        expect(canIsListed(null)).toBe(false);
    });
});

describe('asksFirst', () => {
    it('follows the key', () => {
        expect(asksFirst(() => true)).toBe(true);
        expect(asksFirst(() => false)).toBe(false);
    });

    it('takes a missing schema or key as asking', () => {
        expect(asksFirst(null)).toBe(true);
    });
});

describe('powerNote', () => {
    const ending: PowerId[] = ['log-out', 'restart', 'power-off'];

    it.each(ending)('says whether %s asks', (id) => {
        expect(powerNote(id, true)).toBe('asks-first');
        expect(powerNote(id, false)).toBe('without-asking');
    });

    it.each([true, false])('keeps the lines of Lock and Suspend with asks %s', (asks) => {
        expect(powerNote('lock-screen', asks)).toBe('locks-right-away');
        expect(powerNote('suspend', asks)).toBe('suspends-without-asking');
    });
});

describe('the action of a power command', () => {
    const facts = { kind: 'command', state: 'none', ownAction: 'run-power' } as const;

    it('is its default action, followed by Set Alias and Show Preview', () => {
        expect(actionsFor(facts)).toEqual([
            'run-power',
            'set-alias',
            'set-hotkey',
            'toggle-preview',
        ]);
        expect(hasOtherActions(actionsFor(facts))).toBe(true);
    });

    it('is what line 2 names', () => {
        expect(secondLineOf('none', 'run-power')).toBe('run-power');
    });

    it('is never recorded', () => {
        expect(recordsPick('run-power')).toBe(false);
    });
});
