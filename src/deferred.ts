import GLib from 'gi://GLib';

import { contained } from './lib/contain.js';
import { error } from './lib/log.js';

/** One callback at a time on the next idle; a new one replaces the one still waiting. */
export class Deferred {
    #source = 0;

    // NOTE: docs/architecture.md section 4.5: a throwing `run` is logged.
    run(label: string, run: () => void): void {
        this.cancel();
        this.#source = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this.#source = 0;
            contained(label, run, undefined, error);
            return GLib.SOURCE_REMOVE;
        });
    }

    cancel(): void {
        if (this.#source !== 0) GLib.source_remove(this.#source);
        this.#source = 0;
    }
}
