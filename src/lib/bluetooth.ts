import type { CommandState } from './actions.js';
import type { Report } from './contain.js';
import { SWITCH_LIMIT_MS } from './switch-report.js';

// NOTE: docs/architecture.md section 10.2: BlueZ names each adapter's object `hciN`.
const ADAPTER_PATH = /^\/org\/bluez\/hci(\d+)$/;

/** The adapters BlueZ has, by object path, each with its `Powered`, null when unreadable. */
export type AdapterTable = ReadonlyMap<string, boolean | null>;

export interface Adapter {
    readonly path: string;
    readonly powered: boolean | null;
}

/**
 * The default adapter: the highest numbered one, compared as numbers so `hci10` beats `hci9`,
 * or null without one.
 */
export function defaultAdapter(adapters: AdapterTable): Adapter | null {
    let best: (Adapter & { readonly number: number }) | null = null;
    for (const [path, powered] of adapters) {
        const match = ADAPTER_PATH.exec(path);
        if (match === null) continue;
        const number = Number(match[1]);
        if (best === null || number > best.number) best = { path, powered, number };
    }
    return best === null ? null : { path: best.path, powered: best.powered };
}

export interface BluetoothProperties {
    /** `BluetoothHasAirplaneMode` of Rfkill, null when missing or mistyped. */
    readonly hasAirplaneMode: boolean | null;
    /** `BluetoothHardwareAirplaneMode` of Rfkill. */
    readonly hardwareBlocked: boolean | null;
    /** Null while BlueZ is not there or has not listed its objects. */
    readonly adapters: AdapterTable | null;
}

/**
 * The state of the Bluetooth command (docs/architecture.md section 10.2), or null when it is
 * not to be listed. Without an adapter it is off, because one can appear after the rfkill
 * block is lifted. A default adapter without a readable `Powered` unlists it.
 */
export function bluetoothState(properties: BluetoothProperties): CommandState | null {
    const { hasAirplaneMode, hardwareBlocked, adapters } = properties;
    if (hasAirplaneMode !== true || hardwareBlocked === null || adapters === null) return null;
    if (hardwareBlocked) return 'blocked';
    const adapter = defaultAdapter(adapters);
    if (adapter === null) return 'off';
    if (adapter.powered === null) return null;
    return adapter.powered ? 'on' : 'off';
}

/** The calls a switch makes; each rejects with an error named after the D-Bus error. */
export interface PowerCalls {
    /** Sets `BluetoothAirplaneMode`. */
    setBlocked(blocked: boolean): Promise<void>;
    adapter(): Adapter | null;
    /** Sets `Powered` true on the adapter at `path`. */
    powerOn(path: string): Promise<void>;
    /** A monotonic clock in milliseconds. */
    now(): number;
}

interface Wish {
    readonly until: number;
    // True once the block was lifted, or refused to be.
    unblocked: boolean;
    // The adapter `Powered` was written on, so each one is written once.
    written: string | null;
}

/**
 * Switches Bluetooth as `toggleActive` in js/ui/status/bluetooth.js (GNOME Shell tag 51.2)
 * does: to turn it on, lift the rfkill block, then power the default adapter when it is still
 * off. An adapter that appears within the OSD's wait is powered too, and a turn off drops
 * what a turn on still wants (docs/architecture.md section 10.5).
 */
export class PowerSwitch {
    readonly #calls: PowerCalls;
    readonly #report: Report;
    #wish: Wish | null = null;

    constructor(calls: PowerCalls, report: Report) {
        this.#calls = calls;
        this.#report = report;
    }

    set(on: boolean): void {
        if (!on) {
            this.#wish = null;
            this.#block(true);
            return;
        }
        const wish = {
            until: this.#calls.now() + SWITCH_LIMIT_MS,
            unblocked: false,
            written: null,
        };
        this.#wish = wish;
        this.#block(false, () => {
            wish.unblocked = true;
            this.#power(wish);
        });
    }

    /** The adapters changed. */
    adaptersChanged(): void {
        const wish = this.#wish;
        if (!wish?.unblocked) return;
        if (this.#calls.now() > wish.until) {
            this.#wish = null;
            return;
        }
        this.#power(wish);
    }

    destroy(): void {
        this.#wish = null;
    }

    #block(blocked: boolean, then?: () => void): void {
        this.#calls
            .setBlocked(blocked)
            .catch((error: unknown) => {
                this.#failed('BluetoothAirplaneMode', error);
            })
            .then(then)
            .catch((error: unknown) => {
                this.#failed('Powered', error);
            });
    }

    #power(wish: Wish): void {
        if (wish !== this.#wish) return;
        const adapter = this.#calls.adapter();
        if (adapter === null) {
            wish.written = null;
            return;
        }
        if (adapter.powered === true) {
            this.#wish = null;
            return;
        }
        if (wish.written === adapter.path) return;
        wish.written = adapter.path;
        this.#calls.powerOn(adapter.path).catch((error: unknown) => {
            this.#failed('Powered', error);
        });
    }

    #failed(property: string, error: unknown): void {
        const name = error instanceof Error ? error.name : 'unknown error';
        this.#report(`Set ${property} failed: ${name}`);
    }
}
