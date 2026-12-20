import { describeThrown, type Report } from './contain.js';

/** The timer and log calls a wait makes; the adapter maps them to GLib and the console. */
export interface WaitHost {
    /** Calls `run` every `ms` ms until it returns false. Returns the source id, never 0. */
    addTimeout(ms: number, run: () => boolean): number;
    removeTimeout(id: number): void;
    report: Report;
}

export interface WaitLimits {
    readonly limitMs: number;
    readonly pollMs: number;
}

/** Subscribes to a signal and returns the unsubscribe. */
export type Connect = (check: () => void) => () => void;

// The timer ids and the unsubscribe of one wait; 0 means no timer.
interface Wait {
    poll: number;
    limit: number;
    disconnect: (() => void) | null;
    readonly cancel: () => void;
    readonly finish: (met: boolean) => void;
    readonly holds: () => boolean;
}

/** Waits that end together: `cancelAll()` resolves every pending one false. */
export class Waits {
    readonly #host: WaitHost;
    readonly #limits: WaitLimits;
    readonly #pending = new Set<() => void>();
    #cancelled = false;

    constructor(host: WaitHost, limits: WaitLimits) {
        this.#host = host;
        this.#limits = limits;
    }

    /**
     * Resolves true once `condition` holds, false after the time limit or on `cancelAll()`.
     * It checks on the signal `connect` subscribes to, or else polls. A condition that throws
     * is reported and ends the wait false; the timers of other waits go on.
     */
    until(condition: () => boolean, connect: Connect | null): Promise<boolean> {
        if (this.#cancelled) return Promise.resolve(false);
        return new Promise((resolve) => {
            const wait = this.#newWait(condition, resolve);
            this.#pending.add(wait.cancel);
            if (wait.holds()) {
                wait.finish(true);
                return;
            }
            // holds() ends the wait itself when the condition throws.
            if (!this.#pending.has(wait.cancel)) return;
            wait.limit = this.#host.addTimeout(this.#limits.limitMs, () => {
                wait.limit = 0;
                wait.finish(false);
                return false;
            });
            if (connect === null) this.#poll(wait);
            else
                wait.disconnect = connect(() => {
                    if (wait.holds()) wait.finish(true);
                });
        });
    }

    cancelAll(): void {
        this.#cancelled = true;
        for (const cancel of [...this.#pending]) cancel();
    }

    #newWait(condition: () => boolean, resolve: (met: boolean) => void): Wait {
        const wait: Wait = {
            poll: 0,
            limit: 0,
            disconnect: null,
            cancel: () => {
                wait.finish(false);
            },
            finish: (met) => {
                this.#pending.delete(wait.cancel);
                if (wait.poll !== 0) this.#host.removeTimeout(wait.poll);
                if (wait.limit !== 0) this.#host.removeTimeout(wait.limit);
                wait.poll = 0;
                wait.limit = 0;
                wait.disconnect?.();
                wait.disconnect = null;
                resolve(met);
            },
            holds: () => {
                try {
                    return condition();
                } catch (error: unknown) {
                    this.#host.report(`wait failed: ${describeThrown(error)}`);
                    wait.finish(false);
                    return false;
                }
            },
        };
        return wait;
    }

    #poll(wait: Wait): void {
        wait.poll = this.#host.addTimeout(this.#limits.pollMs, () => {
            // finish() must not remove this source while it runs, so the id is cleared
            // first and restored only when the poll goes on.
            const id = wait.poll;
            wait.poll = 0;
            if (wait.holds()) {
                wait.finish(true);
                return false;
            }
            if (!this.#pending.has(wait.cancel)) return false;
            wait.poll = id;
            return true;
        });
    }
}
