import { describe, expect, it } from 'vitest';

import type { CommandState } from '../src/lib/actions.js';
import { type Switched, SwitchReports, type SwitchTexts } from '../src/lib/switch-report.js';
import type { WaitHost } from '../src/lib/wait.js';

const TEXTS: SwitchTexts = {
    turnedOn: 'Invented on',
    turnedOff: 'Invented off',
    couldNotTurnOn: 'Invented could not turn on',
    couldNotTurnOff: 'Invented could not turn off',
};

// A host with a fake clock: advance() fires every timer that is due, in time order.
class FakeHost implements WaitHost {
    readonly reports: string[] = [];
    #timers: { id: number; ms: number; due: number; run: () => boolean }[] = [];
    #now = 0;
    #next = 1;

    get active(): number {
        return this.#timers.length;
    }

    addTimeout(ms: number, run: () => boolean): number {
        const id = this.#next++;
        this.#timers.push({ id, ms, run, due: this.#now + ms });
        return id;
    }

    removeTimeout(id: number): void {
        this.#timers = this.#timers.filter((timer) => timer.id !== id);
    }

    report = (message: string): void => {
        this.reports.push(message);
    };

    async advance(ms: number): Promise<void> {
        const end = this.#now + ms;
        for (;;) {
            const due = this.#timers.filter((timer) => timer.due <= end);
            const timer = due.sort((a, b) => a.due - b.due)[0];
            if (timer === undefined) break;
            this.#now = timer.due;
            if (timer.run()) timer.due += timer.ms;
            else this.#timers = this.#timers.filter((other) => other.id !== timer.id);
        }
        this.#now = end;
        await settle();
    }
}

function settle(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function setUp(texts: SwitchTexts | null = TEXTS) {
    const host = new FakeHost();
    const shown: string[] = [];
    const target: Switched & { now: CommandState | null } = {
        id: 'invented',
        texts,
        now: 'off',
        state() {
            return this.now;
        },
    };
    const reports = new SwitchReports<typeof target>(host, (_target, text) => {
        shown.push(text);
    });
    return { host, shown, target, reports };
}

describe('SwitchReports', () => {
    it('says the command is on once the state follows', async () => {
        const { host, shown, target, reports } = setUp();
        reports.follow(target, 'turn-on');
        await host.advance(500);
        expect(shown).toEqual([]);
        target.now = 'on';
        await host.advance(50);
        expect(shown).toEqual(['Invented on']);
        expect(host.active).toBe(0);
    });

    it('says the command is off at once when the state already is', async () => {
        const { shown, target, reports } = setUp();
        reports.follow(target, 'turn-off');
        await settle();
        expect(shown).toEqual(['Invented off']);
    });

    it('says it could not turn on after 2 seconds without the state', async () => {
        const { host, shown, target, reports } = setUp();
        reports.follow(target, 'turn-on');
        await host.advance(1999);
        expect(shown).toEqual([]);
        await host.advance(1);
        expect(shown).toEqual(['Invented could not turn on']);
        expect(host.active).toBe(0);
    });

    it('says it could not turn off after 2 seconds without the state', async () => {
        const { host, shown, target, reports } = setUp();
        target.now = 'on';
        reports.follow(target, 'turn-off');
        await host.advance(2000);
        expect(shown).toEqual(['Invented could not turn off']);
    });

    it('says it did not work when reading the state throws', async () => {
        const { host, shown, target, reports } = setUp();
        target.state = () => {
            throw new Error('invented');
        };
        reports.follow(target, 'turn-on');
        await settle();
        expect(shown).toEqual(['Invented could not turn on']);
        expect(host.reports).toHaveLength(1);
    });

    it('speaks only for the newest switch of a command', async () => {
        const { host, shown, target, reports } = setUp();
        reports.follow(target, 'turn-on');
        reports.follow(target, 'turn-off');
        await host.advance(2000);
        expect(shown).toEqual(['Invented off']);
    });

    it('waits for nothing when the command has no texts', () => {
        const { host, target, reports } = setUp(null);
        reports.follow(target, 'turn-on');
        expect(host.active).toBe(0);
    });

    it('waits for nothing after Open', () => {
        const { host, target, reports } = setUp();
        reports.follow(target, 'open');
        expect(host.active).toBe(0);
    });

    it('names the hardware switch at once for a blocked command', () => {
        const { host, shown, target, reports } = setUp();
        const blocked = { ...target, block: { label: 'Invented', message: 'Invented blocked' } };
        reports.follow(blocked, 'show-block');
        expect(shown).toEqual(['Invented blocked']);
        expect(host.active).toBe(0);
    });

    it('says nothing for a blocked action of a command without block texts', () => {
        const { host, shown, target, reports } = setUp();
        reports.follow(target, 'show-block');
        expect(shown).toEqual([]);
        expect(host.active).toBe(0);
    });

    it('drops the wait of an earlier switch once the blocked message shows', async () => {
        const { host, shown, target, reports } = setUp();
        const block = { label: 'Invented', message: 'Invented blocked' };
        const blockable = Object.assign(target, { block });
        reports.follow(blockable, 'turn-on');
        reports.follow(blockable, 'show-block');
        await host.advance(2000);
        expect(shown).toEqual(['Invented blocked']);
    });

    it('removes its timers and says nothing on destroy()', async () => {
        const { host, shown, target, reports } = setUp();
        reports.follow(target, 'turn-on');
        reports.destroy();
        await settle();
        expect(host.active).toBe(0);
        expect(shown).toEqual([]);
    });
});
