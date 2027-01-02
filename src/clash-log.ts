import type Gio from 'gi://Gio';

import { type Binding, findClashes } from './lib/accelerator.js';
import { error, warn } from './lib/log.js';
import { HOTKEY_SLOTS, TOGGLE_KEY } from './lib/settings.js';
import { UndoList } from './lib/undo.js';
import {
    ExtensionShortcuts,
    GnomeShortcuts,
    PortalShortcuts,
    type ShortcutWatcher,
} from './shortcuts.js';

const OWN_KEYS = [TOGGLE_KEY, ...HOTKEY_SLOTS];

/**
 * Watches the shortcuts other parts of the desktop bind and logs once each clash with the
 * toggle key or a hotkey slot, also between two of Kompas's own keys. `destroy()` ends every
 * watcher and the settings signal; one that throws is reported and the rest still run.
 */
export class ClashLog {
    readonly #settings: Gio.Settings;
    readonly #watchers: ShortcutWatcher[] = [];
    readonly #undo = new UndoList(error);
    // Each clash is logged once: "<key>\n<accelerator>\n<source>".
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
            for (const key of OWN_KEYS) settings.connectObject(`changed::${key}`, check, this);
            this.#undo.add('settings signal', () => {
                settings.disconnectObject(this);
            });
            this.#log();
        } catch (thrown) {
            this.destroy();
            throw thrown;
        }
    }

    /** Whether another shortcut holds the keystroke of Kompas's `key`. */
    shared(key: string): boolean {
        const bindings = this.#watchers.flatMap((watcher) => watcher.bindings());
        return findClashes(this.#settings.get_strv(key), bindings).length > 0;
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
        const bindings = this.#watchers.flatMap((watcher) => watcher.bindings());
        const earlier: Binding[] = [];
        // Each of Kompas's keys is compared with the ones before it, so a pair shows once.
        for (const key of OWN_KEYS) {
            const own = this.#settings.get_strv(key);
            this.#logClashes(key, own, [...bindings, ...earlier]);
            earlier.push({ source: key, accelerators: own });
        }
    }

    #logClashes(key: string, own: readonly string[], bindings: readonly Binding[]): void {
        for (const clash of findClashes(own, bindings)) {
            const id = `${key}\n${clash.accelerator}\n${clash.source}`;
            if (this.#logged.has(id)) continue;
            this.#logged.add(id);
            warn(`${clash.accelerator} of ${key} is also bound by ${clash.source}`);
        }
    }
}
