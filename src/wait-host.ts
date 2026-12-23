import GLib from 'gi://GLib';

import { error } from './lib/log.js';
import type { WaitHost } from './lib/wait.js';

/** The GLib timers of a `Waits`; `label` starts each line it logs. */
export function glibWaitHost(label: string): WaitHost {
    return {
        addTimeout: (ms, run) =>
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () =>
                run() ? GLib.SOURCE_CONTINUE : GLib.SOURCE_REMOVE,
            ),
        removeTimeout: (id) => {
            GLib.source_remove(id);
        },
        report: (message) => {
            error(`${label} ${message}`);
        },
    };
}
