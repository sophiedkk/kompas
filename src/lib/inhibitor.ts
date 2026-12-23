import { describeThrown, type Report } from './contain.js';

/** The two calls of an inhibitor. A rejection is an `Error` whose name may be logged. */
export interface InhibitCalls {
    /** Takes an inhibitor and resolves to its cookie. It must not give up on the reply. */
    inhibit(): Promise<number>;
    /** Gives the inhibitor of `cookie` back. */
    uninhibit(cookie: number): Promise<void>;
}

/**
 * The cookie of one inhibitor (docs/architecture.md section 10.5). It runs one call at a
 * time, and the last wish wins.
 */
export class Inhibitor {
    readonly #calls: InhibitCalls;
    readonly #changed: () => void;
    readonly #report: Report;
    #cookie: number | null = null;
    #wanted = false;
    // Counts the wishes, so a failed call knows whether a newer one arrived.
    #wishes = 0;
    // Counts the services lost, so a reply of an earlier one is dropped.
    #losses = 0;
    #busy = false;
    #returning = false;
    #destroyed = false;

    constructor(calls: InhibitCalls, changed: () => void, report: Report) {
        this.#calls = calls;
        this.#changed = changed;
        this.#report = report;
    }

    get held(): boolean {
        return this.#cookie !== null;
    }

    set(wanted: boolean): void {
        if (this.#destroyed) return;
        this.#wanted = wanted;
        this.#wishes++;
        this.#drive().catch((error: unknown) => {
            this.#report(`switching failed: ${describeThrown(error)}`);
        });
    }

    /** The service went away and its inhibitors with it, so there is no cookie to give back. */
    lost(): void {
        this.#losses++;
        this.#wanted = false;
        if (this.#cookie === null) return;
        this.#cookie = null;
        this.#changed();
    }

    /** Gives the cookie back without waiting; a cookie still on its way follows when it arrives. */
    destroy(): void {
        if (this.#destroyed) return;
        this.#destroyed = true;
        const cookie = this.#cookie;
        this.#cookie = null;
        // A cookie that is on its way back is not sent twice.
        if (cookie !== null && !this.#returning) this.#discard(cookie);
    }

    async #drive(): Promise<void> {
        if (this.#busy) return;
        this.#busy = true;
        try {
            while (!this.#destroyed && this.#wanted !== this.held) {
                const wish = this.#wishes;
                const done = this.#cookie === null ? await this.#take() : await this.#giveBack();
                // A failed call is not repeated unless you asked again while it ran.
                if (!done && wish === this.#wishes) this.#wanted = this.held;
            }
        } finally {
            this.#busy = false;
        }
    }

    async #take(): Promise<boolean> {
        const losses = this.#losses;
        let cookie: number;
        try {
            cookie = await this.#calls.inhibit();
        } catch (error: unknown) {
            this.#report(`Inhibit failed: ${nameOf(error)}`);
            return false;
        }
        if (losses !== this.#losses) return false;
        if (this.#destroyed) {
            this.#discard(cookie);
            return true;
        }
        this.#cookie = cookie;
        this.#changed();
        return true;
    }

    // NOTE: a failed Uninhibit keeps the cookie, so the state stays on: the inhibitor may still
    // exist, and Turn off or disable() can try again. No specification governs this: our own design.
    async #giveBack(): Promise<boolean> {
        const cookie = this.#cookie;
        if (cookie === null) return true;
        this.#returning = true;
        try {
            await this.#calls.uninhibit(cookie);
        } catch (error: unknown) {
            this.#report(`Uninhibit failed: ${nameOf(error)}`);
            return false;
        } finally {
            this.#returning = false;
        }
        // lost() may have dropped the cookie meanwhile.
        if (this.#cookie === cookie) {
            this.#cookie = null;
            this.#changed();
        }
        return true;
    }

    #discard(cookie: number): void {
        this.#calls.uninhibit(cookie).catch((error: unknown) => {
            this.#report(`Uninhibit failed: ${nameOf(error)}`);
        });
    }
}

function nameOf(error: unknown): string {
    return error instanceof Error ? error.name : `thrown ${typeof error}`;
}
