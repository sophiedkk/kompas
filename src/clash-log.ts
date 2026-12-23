import type Gio from 'gi://Gio';

import { findClashes } from './lib/accelerator.js';
import { error, warn } from './lib/log.js';
import { TOGGLE_KEY } from './lib/settings.js';
import { UndoList } from './lib/undo.js';
import {
    ExtensionShortcuts,
    GnomeShortcuts,
    PortalShortcuts,
    type ShortcutWatcher,
} from './shortcuts.js';

/**
 * Watches the shortcuts other parts of the desktop bind and logs each clash with the toggle
 * key once. `destroy()` ends every watcher and the settings signal; one that throws is
 * reported and the rest still run.
 */
export class ClashLog {
    readonly #settings: Gio.Settings;
    readonly #watchers: ShortcutWatcher[] = [];
    readonly #undo = new UndoList(error);
    // Each clash is logged once: "<accelerator>\n<source>".
    readonly #logged = new Set<string>();
    #destroyed = false;

    constructor(settings: Gio.Settings, uuid: string) {
        this.#settings = settings;
        // The caller registers destroy() only once the constructor returned, so a failure
        // here releases what was built so far.
        try {
            const check = (): void => {
                this.#log();
            };
            this.#watch('GNOME shortcuts', new GnomeShortcuts(check));
            this.#watch('extension shortcuts', new ExtensionShortcuts(uuid, check));
            this.#watch('portal shortcuts', new PortalShortcuts(check));
            settings.connectObject(`changed::${TOGGLE_KEY}`, check, this);
            this.#undo.add('settings signal', () => {
                settings.disconnectObject(this);
            });
            this.#log();
        } catch (thrown) {
            this.destroy();
            throw thrown;
        }
    }

    destroy(): void {
        this.#destroyed = true;
        this.#undo.runAll();
        this.#logged.clear();
    }

    #watch(label: string, watcher: ShortcutWatcher): void {
        this.#watchers.push(watcher);
        this.#undo.add(label, () => {
            this.#watchers.splice(this.#watchers.indexOf(watcher), 1);
            watcher.destroy();
        });
    }

    // NOTE: docs/architecture.md section 5.4: meta_display_grab_accelerator (keybindings.c,
    // Mutter 51.2) refuses a keystroke Kompas holds, so a clashing GNOME shortcut goes silent.
    #log(): void {
        if (this.#destroyed) return;
        const own = this.#settings.get_strv(TOGGLE_KEY);
        const bindings = this.#watchers.flatMap((watcher) => watcher.bindings());
        for (const clash of findClashes(own, bindings)) {
            const id = `${clash.accelerator}\n${clash.source}`;
            if (this.#logged.has(id)) continue;
            this.#logged.add(id);
            warn(`${clash.accelerator} of ${TOGGLE_KEY} is also bound by ${clash.source}`);
        }
    }
}
