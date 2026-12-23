import { describe, expect, it } from 'vitest';

import { type InhibitCalls, Inhibitor } from '../src/lib/inhibitor.js';

interface Pending {
    readonly cookie: number | null;
    resolve(cookie?: number): void;
    reject(name: string): void;
}

// The two calls as promises a test settles by hand.
class FakeCalls implements InhibitCalls {
    readonly log: string[] = [];
    readonly pending: Pending[] = [];

    inhibit(): Promise<number> {
        this.log.push('inhibit');
        return this.#call(null);
    }

    async uninhibit(cookie: number): Promise<void> {
        this.log.push(`uninhibit ${String(cookie)}`);
        await this.#call(cookie);
    }

    #call(cookie: number | null): Promise<number> {
        return new Promise((resolve, reject) => {
            this.pending.push({
                cookie,
                resolve: (value = 0) => {
                    resolve(value);
                },
                reject: (name) => {
                    const error = new Error('invented detail');
                    error.name = name;
                    reject(error);
                },
            });
        });
    }

    /** Answers the oldest open call and lets the replies run. */
    async reply(cookie?: number): Promise<void> {
        this.#take().resolve(cookie);
        await settle();
    }

    async fail(name = 'local.invented.Error'): Promise<void> {
        this.#take().reject(name);
        await settle();
    }

    #take(): Pending {
        const next = this.pending.shift();
        if (next === undefined) throw new Error('no call is open');
        return next;
    }
}

function settle(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function setUp() {
    const calls = new FakeCalls();
    const reports: string[] = [];
    const states: boolean[] = [];
    const inhibitor: Inhibitor = new Inhibitor(
        calls,
        () => {
            states.push(inhibitor.held);
        },
        (message) => {
            reports.push(message);
        },
    );
    return { calls, inhibitor, reports, states };
}

async function setUpHeld(cookie = 7) {
    const set = setUp();
    set.inhibitor.set(true);
    await set.calls.reply(cookie);
    return set;
}

describe('Inhibitor', () => {
    it('is held only once the cookie arrived', async () => {
        const { calls, inhibitor, states } = setUp();
        inhibitor.set(true);
        expect(inhibitor.held).toBe(false);
        await calls.reply(7);
        expect(inhibitor.held).toBe(true);
        expect(states).toEqual([true]);
    });

    it('gives the same cookie back', async () => {
        const { calls, inhibitor, states } = await setUpHeld(7);
        inhibitor.set(false);
        await calls.reply();
        expect(calls.log).toEqual(['inhibit', 'uninhibit 7']);
        expect(inhibitor.held).toBe(false);
        expect(states).toEqual([true, false]);
    });

    it('takes no second inhibitor while one is held', async () => {
        const { calls, inhibitor } = await setUpHeld();
        inhibitor.set(true);
        expect(calls.log).toEqual(['inhibit']);
    });

    it('lets a second switch wait for the first reply', async () => {
        const { calls, inhibitor } = setUp();
        inhibitor.set(true);
        inhibitor.set(false);
        expect(calls.log).toEqual(['inhibit']);
        await calls.reply(7);
        expect(calls.log).toEqual(['inhibit', 'uninhibit 7']);
    });

    it('lets the last wish win', async () => {
        const { calls, inhibitor } = setUp();
        inhibitor.set(true);
        inhibitor.set(false);
        inhibitor.set(true);
        await calls.reply(7);
        expect(calls.log).toEqual(['inhibit']);
        expect(inhibitor.held).toBe(true);
    });

    it('gives a cookie that arrives after destroy() back at once', async () => {
        const { calls, inhibitor, states } = setUp();
        inhibitor.set(true);
        inhibitor.destroy();
        await calls.reply(7);
        expect(calls.log).toEqual(['inhibit', 'uninhibit 7']);
        expect(inhibitor.held).toBe(false);
        expect(states).toEqual([]);
    });

    it('sends Uninhibit on destroy() without waiting for the reply', async () => {
        const { calls, inhibitor } = await setUpHeld(7);
        inhibitor.destroy();
        expect(calls.log).toEqual(['inhibit', 'uninhibit 7']);
        expect(inhibitor.held).toBe(false);
    });

    it('gives the cookie back once when destroy() runs twice', async () => {
        const { calls, inhibitor } = await setUpHeld(7);
        inhibitor.destroy();
        inhibitor.destroy();
        expect(calls.log).toEqual(['inhibit', 'uninhibit 7']);
    });

    it('does not repeat an Uninhibit that is on its way at destroy()', async () => {
        const { calls, inhibitor } = await setUpHeld(7);
        inhibitor.set(false);
        inhibitor.destroy();
        await calls.reply();
        expect(calls.log).toEqual(['inhibit', 'uninhibit 7']);
    });

    it('makes no call after destroy()', () => {
        const { calls, inhibitor } = setUp();
        inhibitor.destroy();
        inhibitor.set(true);
        expect(calls.log).toEqual([]);
    });

    it('stays off and logs the error name only when Inhibit fails', async () => {
        const { calls, inhibitor, reports, states } = setUp();
        inhibitor.set(true);
        await calls.fail();
        expect(inhibitor.held).toBe(false);
        expect(states).toEqual([]);
        expect(calls.log).toEqual(['inhibit']);
        expect(reports).toEqual(['Inhibit failed: local.invented.Error']);
    });

    it('tries again when you asked again while the failing Inhibit ran', async () => {
        const { calls, inhibitor } = setUp();
        inhibitor.set(true);
        inhibitor.set(true);
        await calls.fail();
        await calls.reply(8);
        expect(calls.log).toEqual(['inhibit', 'inhibit']);
        expect(inhibitor.held).toBe(true);
    });

    it('stays on and logs the error name only when Uninhibit fails', async () => {
        const { calls, inhibitor, reports } = await setUpHeld();
        inhibitor.set(false);
        await calls.fail();
        expect(inhibitor.held).toBe(true);
        expect(calls.pending).toHaveLength(0);
        expect(reports).toEqual(['Uninhibit failed: local.invented.Error']);
    });

    it('sends a failed Uninhibit again on the next Turn off', async () => {
        const { calls, inhibitor } = await setUpHeld(7);
        inhibitor.set(false);
        await calls.fail();
        inhibitor.set(false);
        await calls.reply();
        expect(calls.log).toEqual(['inhibit', 'uninhibit 7', 'uninhibit 7']);
        expect(inhibitor.held).toBe(false);
    });

    it('sends a failed Uninhibit again on destroy()', async () => {
        const { calls, inhibitor } = await setUpHeld(7);
        inhibitor.set(false);
        await calls.fail();
        inhibitor.destroy();
        expect(calls.log).toEqual(['inhibit', 'uninhibit 7', 'uninhibit 7']);
    });

    it('logs an Uninhibit that fails on destroy()', async () => {
        const { calls, inhibitor, reports } = await setUpHeld();
        inhibitor.destroy();
        await calls.fail();
        expect(reports).toEqual(['Uninhibit failed: local.invented.Error']);
    });

    it('drops the cookie of a lost service without a call', async () => {
        const { calls, inhibitor, states } = await setUpHeld();
        inhibitor.lost();
        expect(inhibitor.held).toBe(false);
        expect(calls.log).toEqual(['inhibit']);
        expect(states).toEqual([true, false]);
    });

    it('drops a cookie of a service that was lost while the call ran', async () => {
        const { calls, inhibitor } = setUp();
        inhibitor.set(true);
        inhibitor.lost();
        await calls.reply(7);
        expect(inhibitor.held).toBe(false);
        expect(calls.log).toEqual(['inhibit']);
    });
});
