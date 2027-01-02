import { describe, expect, it } from 'vitest';

import { type MonitorFacts, monitorToUse } from '../src/lib/monitor.js';

function facts(changed: Partial<MonitorFacts>): MonitorFacts {
    return { overviewOpen: false, focused: -1, pointer: 0, primary: 0, count: 3, ...changed };
}

describe('monitorToUse', () => {
    it('takes the monitor of the focused window over the one with the pointer', () => {
        expect(monitorToUse(facts({ focused: 2, pointer: 1 }))).toBe(2);
    });

    it('takes the monitor with the pointer without a focused window', () => {
        expect(monitorToUse(facts({ pointer: 1 }))).toBe(1);
    });

    it('takes the primary monitor while the overview is open', () => {
        expect(monitorToUse(facts({ overviewOpen: true, focused: 2, primary: 1 }))).toBe(1);
    });

    it('takes the primary monitor for an index no monitor has', () => {
        expect(monitorToUse(facts({ focused: 3, primary: 1 }))).toBe(1);
    });

    it('takes the primary monitor for a negative pointer monitor', () => {
        expect(monitorToUse(facts({ pointer: -1, primary: 2 }))).toBe(2);
    });

    it('gives no monitor when there is none', () => {
        expect(monitorToUse(facts({ count: 0 }))).toBeNull();
    });
});
