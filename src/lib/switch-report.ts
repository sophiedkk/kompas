import type { CommandAction, CommandState } from './actions.js';
import { describeThrown } from './contain.js';
import { type WaitHost, Waits } from './wait.js';

// NOTE: docs/architecture.md section 10.1: the OSD waits at most 2 seconds. The state is read
// every 50 ms. No specification governs either: our own design.
export const SWITCH_LIMIT_MS = 2000;
const POLL_MS = 50;

/** The OSD texts of a command whose effect you cannot see, as whole translated sentences. */
export interface SwitchTexts {
    readonly turnedOn: string;
    readonly turnedOff: string;
    readonly couldNotTurnOn: string;
    readonly couldNotTurnOff: string;
}

/** What a blocked command says instead of switching. */
export interface BlockTexts {
    /** The second line and the action list row, such as which switch holds it. */
    readonly label: string;
    /** The OSD sentence, which names the command. */
    readonly message: string;
}

/** What a command tells about itself after a switch. */
export interface Switched {
    readonly id: string;
    /** The texts, or null for a command that shows no OSD. */
    readonly texts: SwitchTexts | null;
    /** Only a command that a hardware switch can block has these. */
    readonly block?: BlockTexts;
    state(): CommandState | null;
}

/**
 * Says how a switch ended (docs/architecture.md section 10.1): once the command has the new
 * state, or once the time limit passed without it. A blocked command is told of at once.
 */
export class SwitchReports<T extends Switched> {
    readonly #waits: Waits;
    readonly #host: WaitHost;
    readonly #show: (target: T, text: string) => void;
    // The newest switch of each command, so an earlier one says nothing.
    readonly #latest = new Map<string, number>();
    #destroyed = false;

    constructor(host: WaitHost, show: (target: T, text: string) => void) {
        this.#host = host;
        this.#show = show;
        this.#waits = new Waits(host, { limitMs: SWITCH_LIMIT_MS, pollMs: POLL_MS });
    }

    follow(target: T, action: CommandAction): void {
        if (action === 'open') return;
        const turn = (this.#latest.get(target.id) ?? 0) + 1;
        this.#latest.set(target.id, turn);
        if (action === 'show-block') {
            if (target.block !== undefined) this.#show(target, target.block.message);
            return;
        }
        const texts = target.texts;
        if (texts === null) return;
        const on = action === 'turn-on';
        this.#waits
            .until(() => target.state() === (on ? 'on' : 'off'), null)
            .then((met) => {
                if (this.#destroyed || this.#latest.get(target.id) !== turn) return;
                const done = on ? texts.turnedOn : texts.turnedOff;
                const failed = on ? texts.couldNotTurnOn : texts.couldNotTurnOff;
                this.#show(target, met ? done : failed);
            })
            .catch((error: unknown) => {
                this.#host.report(`${target.id} OSD failed: ${describeThrown(error)}`);
            });
    }

    /** Ends every wait without an OSD. */
    destroy(): void {
        this.#destroyed = true;
        this.#waits.cancelAll();
    }
}
