import type Gio from 'gi://Gio';
import type GLib from 'gi://GLib';

import { ClipboardWatcher } from './clipboard-watcher.js';
import { ClipboardHistory, isTurnedOff } from './lib/clipboard-history.js';
import { CLIPBOARD_HISTORY_KEY } from './lib/settings.js';
import { SignalTracker } from './signal-tracker.js';

// NOTE: docs/architecture.md section 10.11: ENABLED_EXTENSIONS_KEY and its neighbours in
// js/ui/extensionSystem.js (tag 51.2) have already changed when disable() runs.
function turnedOff(uuid: string): boolean {
    const shell = global.settings;
    return isTurnedOff(
        {
            enabled: shell.get_strv('enabled-extensions'),
            disabled: shell.get_strv('disabled-extensions'),
            allDisabled: shell.get_boolean('disable-user-extensions'),
        },
        uuid,
    );
}

/**
 * Owns the clipboard history for as long as the `Extension` object lives, and its watcher while
 * Kompas is enabled and the setting is on (docs/architecture.md section 10.11).
 */
export class ClipboardKeeper {
    readonly history = new ClipboardHistory<GLib.Bytes>({
        samePng: (a, b) => a.equal(b),
        now: () => Date.now(),
    });
    readonly #uuid: string;
    readonly #tracker = new SignalTracker();
    #watcher: ClipboardWatcher | null = null;

    constructor(uuid: string) {
        this.#uuid = uuid;
    }

    /** True while copies are followed. */
    get watching(): boolean {
        return this.#watcher !== null;
    }

    /** True while a copy is being read. */
    get reading(): boolean {
        return this.#watcher?.reading ?? false;
    }

    enable(settings: Gio.Settings): void {
        this.#tracker.connect(settings, `changed::${CLIPBOARD_HISTORY_KEY}`, () => {
            this.#follow(settings);
        });
        this.#follow(settings);
    }

    /** Drops every item, and a copy still being read, which was made before this. */
    clear(): void {
        this.#watcher?.cancelRead();
        this.history.clear();
    }

    /** Stops following copies; the items stay unless Kompas itself is turned off. */
    disable(): void {
        this.#tracker.disconnectAll();
        this.#stop();
        if (turnedOff(this.#uuid)) this.history.reset();
    }

    // A setting that is off clears, also one that went off while Kompas was disabled.
    #follow(settings: Gio.Settings): void {
        if (settings.get_boolean(CLIPBOARD_HISTORY_KEY)) {
            this.#watcher ??= new ClipboardWatcher(this.history, settings);
            return;
        }
        this.#stop();
        this.history.reset();
    }

    #stop(): void {
        this.#watcher?.destroy();
        this.#watcher = null;
    }
}
