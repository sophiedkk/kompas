import type Clutter from 'gi://Clutter';
import type GObject from 'gi://GObject';

import type { EventEmitter } from 'resource:///org/gnome/shell/misc/signals.js';

// NOTE: docs/architecture.md section 4.3: connectObject and disconnectObject work per
// emitter (js/misc/signalTracker.js, tag 51.2), so the tracker keeps its emitters.
export class SignalTracker {
    readonly #emitters = new Set<GObject.Object | EventEmitter>();

    connect<E extends GObject.Object, K extends keyof E['$signals'] & string>(
        emitter: E,
        signal: K,
        handler: GObject.SignalCallback<E, E['$signals'][K]>,
    ): void {
        emitter.connectObject(signal, handler, this);
        this.#emitters.add(emitter);
    }

    /** Connects to an actor the caller destroys; the shell disconnects it on destroy. */
    connectToOwned<E extends Clutter.Actor, K extends keyof E['$signals'] & string>(
        emitter: E,
        signal: K,
        handler: GObject.SignalCallback<E, E['$signals'][K]>,
    ): void {
        emitter.connectObject(signal, handler, this);
    }

    // NOTE: EventEmitter has connectObject and disconnectObject as well (js/misc/signals.js,
    // tag 51.2), and Main.extensionManager is one, not a GObject.
    connectToEmitter(emitter: EventEmitter, signal: string, handler: () => void): void {
        emitter.connectObject(signal, handler, this);
        this.#emitters.add(emitter);
    }

    disconnectAll(): void {
        for (const emitter of this.#emitters) emitter.disconnectObject(this);
        this.#emitters.clear();
    }
}
