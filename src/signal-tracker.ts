import type Clutter from 'gi://Clutter';
import type GObject from 'gi://GObject';

// NOTE: docs/architecture.md section 4.3: connectObject and disconnectObject work per
// emitter (js/misc/signalTracker.js, tag 51.2), so the tracker keeps its emitters.
export class SignalTracker {
    readonly #emitters = new Set<GObject.Object>();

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

    disconnectAll(): void {
        for (const emitter of this.#emitters) emitter.disconnectObject(this);
        this.#emitters.clear();
    }
}
