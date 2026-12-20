import { describe, expect, it } from 'vitest';

import { type WaitHost, Waits } from '../src/lib/wait.js';

interface Timer {
    readonly id: number;
    readonly ms: number;
    readonly run: () => boolean;
}

// A host with a fake clock: advance() fires every timer that is due, in time order.
class FakeHost implements WaitHost {
    readonly reports: string[] = [];
    readonly removed: number[] = [];
    #timers: (Timer & { due: number })[] = [];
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
        this.removed.push(id);
        this.#timers = this.#timers.filter((timer) => timer.id !== id);
    }

    report = (message: string): void => {
        this.reports.push(message);
    };

    advance(ms: number): void {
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
    }
}

const LIMITS = { limitMs: 250, pollMs: 10 };

function setup(): { host: FakeHost; waits: Waits } {
    const host = new FakeHost();
    return { host, waits: new Waits(host, LIMITS) };
}

async function settled(promise: Promise<boolean>): Promise<boolean | 'pending'> {
    return Promise.race([promise, Promise.resolve('pending' as const)]);
}

describe('polling wait', () => {
    it('resolves true at once when the condition already holds, and starts no timer', async () => {
        const { host, waits } = setup();
        expect(await waits.until(() => true, null)).toBe(true);
        expect(host.active).toBe(0);
    });

    it('resolves true on the first poll that finds the condition met', async () => {
        const { host, waits } = setup();
        let met = false;
        const wait = waits.until(() => met, null);
        host.advance(30);
        expect(await settled(wait)).toBe('pending');
        met = true;
        host.advance(10);
        expect(await wait).toBe(true);
        expect(host.active).toBe(0);
    });

    it('resolves false at the time limit and removes the poll', async () => {
        const { host, waits } = setup();
        const wait = waits.until(() => false, null);
        host.advance(249);
        expect(await settled(wait)).toBe('pending');
        host.advance(1);
        expect(await wait).toBe(false);
        expect(host.active).toBe(0);
    });
});

describe('signal wait', () => {
    it('resolves true when the signal finds the condition met, and disconnects', async () => {
        const { host, waits } = setup();
        let met = false;
        let check: () => void = () => undefined;
        let disconnected = 0;
        const wait = waits.until(
            () => met,
            (callback) => {
                check = callback;
                return () => {
                    disconnected += 1;
                };
            },
        );
        check();
        expect(await settled(wait)).toBe('pending');
        met = true;
        check();
        expect(await wait).toBe(true);
        expect(disconnected).toBe(1);
        expect(host.active).toBe(0);
    });

    it('does not poll', () => {
        const { host, waits } = setup();
        void waits.until(
            () => false,
            () => () => undefined,
        );
        expect(host.active).toBe(1);
    });

    it('resolves false at the time limit and disconnects', async () => {
        const { host, waits } = setup();
        let disconnected = 0;
        const wait = waits.until(
            () => false,
            () => () => {
                disconnected += 1;
            },
        );
        host.advance(250);
        expect(await wait).toBe(false);
        expect(disconnected).toBe(1);
    });
});

describe('a condition that throws', () => {
    it('ends a polling wait false, reports it and leaves no timer', async () => {
        const { host, waits } = setup();
        let calls = 0;
        const wait = waits.until(() => {
            calls += 1;
            if (calls > 1) throw new Error('typed text');
            return false;
        }, null);
        host.advance(10);
        expect(await wait).toBe(false);
        expect(host.reports).toHaveLength(1);
        expect(host.reports[0]).toContain('wait failed: Error');
        expect(host.reports[0]).not.toContain('typed text');
        expect(host.active).toBe(0);
    });

    it('ends a wait false when the first check throws, with no timer started', async () => {
        const { host, waits } = setup();
        const wait = waits.until(() => {
            throw new Error('invented failure');
        }, null);
        expect(await wait).toBe(false);
        expect(host.reports).toHaveLength(1);
        expect(host.active).toBe(0);
    });

    it('ends a signal wait false and disconnects', async () => {
        const { host, waits } = setup();
        let calls = 0;
        let check: () => void = () => undefined;
        let disconnected = 0;
        const wait = waits.until(
            () => {
                calls += 1;
                if (calls > 1) throw new Error('invented failure');
                return false;
            },
            (callback) => {
                check = callback;
                return () => {
                    disconnected += 1;
                };
            },
        );
        check();
        expect(await wait).toBe(false);
        expect(disconnected).toBe(1);
        expect(host.active).toBe(0);
    });

    it('leaves a later wait working', async () => {
        const { host, waits } = setup();
        expect(
            await waits.until(() => {
                throw new Error('invented failure');
            }, null),
        ).toBe(false);
        let met = false;
        const wait = waits.until(() => met, null);
        met = true;
        host.advance(10);
        expect(await wait).toBe(true);
    });
});

describe('cancelAll', () => {
    it('resolves every pending wait false and removes its timers', async () => {
        const { host, waits } = setup();
        const polling = waits.until(() => false, null);
        const signal = waits.until(
            () => false,
            () => () => undefined,
        );
        waits.cancelAll();
        expect(await polling).toBe(false);
        expect(await signal).toBe(false);
        expect(host.active).toBe(0);
    });

    it('makes a later wait resolve false without a timer', async () => {
        const { host, waits } = setup();
        waits.cancelAll();
        expect(await waits.until(() => true, null)).toBe(false);
        expect(host.active).toBe(0);
    });
});
