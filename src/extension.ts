import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type Gio from 'gi://Gio';

import { GioHistoryFile } from './history-file.js';
import { findClashes } from './lib/accelerator.js';
import { HistoryStore } from './lib/history.js';
import { logLine } from './lib/log.js';
import { LIST_ROWS_KEY, MAX_RESULTS_KEY, POPUP_WIDTH_KEY, TOGGLE_KEY } from './lib/settings.js';
import { popupSize } from './lib/size.js';
import { PasteBack } from './paste-back.js';
import { Popup } from './popup.js';
import { ExtensionShortcuts, GnomeShortcuts, PortalShortcuts } from './shortcuts.js';
import { AppSource } from './sources/apps.js';
import { CombinedSource } from './sources/combined.js';
import { EmptyStateSource } from './sources/empty-state.js';
import { ProviderSource } from './sources/providers.js';
import { WindowSource } from './sources/windows.js';

export default class KompasExtension extends Extension {
    #popup: Popup | null = null;
    #paster: PasteBack | null = null;
    #apps: AppSource | null = null;
    #providers: ProviderSource | null = null;
    #history: HistoryStore | null = null;
    #emptyState: EmptyStateSource | null = null;
    #shortcutAdded = false;
    #settings: Gio.Settings | null = null;
    #gnomeShortcuts: GnomeShortcuts | null = null;
    #extensionShortcuts: ExtensionShortcuts | null = null;
    #portalShortcuts: PortalShortcuts | null = null;
    // Each clash is logged once per enable: "<accelerator>\n<source>".
    readonly #loggedClashes = new Set<string>();

    /** Test hook: the headless harness reads it through `Main.extensionManager.lookup(uuid).stateObj.popup`. */
    get popup(): Popup | null {
        return this.#popup;
    }

    // eslint-disable-next-line max-lines-per-function -- TODO(#104): an undo list replaces the hand-written enable steps
    override enable(): void {
        // NOTE: _callExtensionEnable in js/ui/extensionSystem.js (tag 51.2) never calls
        // disable() after enable() throws, so enable() releases its own partial work.
        try {
            this.#apps = new AppSource();
            this.#providers = new ProviderSource();
            const history = new HistoryStore(new GioHistoryFile(), {
                warn: (message) => {
                    console.warn(logLine(message));
                },
                error: (message) => {
                    console.error(logLine(message));
                },
            });
            this.#history = history;
            // load() handles its own failures; this catch only keeps the promise handled.
            history.load().catch(() => {
                console.error(logLine('pick history: loading failed'));
            });
            const settings = this.getSettings();
            this.#settings = settings;
            const windows = new WindowSource();
            const paster = new PasteBack();
            this.#paster = paster;
            this.#emptyState = new EmptyStateSource(settings, this.#apps, windows, history);
            this.#popup = new Popup(
                new CombinedSource(
                    this.#apps,
                    windows,
                    this.#providers,
                    history,
                    this.#emptyState,
                    () => settings.get_uint(MAX_RESULTS_KEY),
                ),
                paster,
                () =>
                    popupSize(settings.get_uint(POPUP_WIDTH_KEY), settings.get_uint(LIST_ROWS_KEY)),
            );
            // NOTE: docs/architecture.md section 5.4: POPUP in the modes lets the shortcut
            // close the open popup (js/ui/windowManager.js, tag 51.2).
            const action = Main.wm.addKeybinding(
                TOGGLE_KEY,
                settings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
                () => {
                    this.#popup?.toggle();
                },
            );
            // NOTE: addKeybinding returns the guint of meta_display_add_keybinding
            // (src/core/keybindings.c, Mutter 51.2), typed as a plain number.
            const none: number = Meta.KeyBindingAction.NONE;
            this.#shortcutAdded = action !== none;
            if (!this.#shortcutAdded)
                console.warn(
                    logLine(`${TOGGLE_KEY} is already registered; running without a shortcut`),
                );
            this.#gnomeShortcuts = new GnomeShortcuts(() => {
                this.#logClashes();
            });
            this.#extensionShortcuts = new ExtensionShortcuts(this.uuid, () => {
                this.#logClashes();
            });
            this.#portalShortcuts = new PortalShortcuts(() => {
                this.#logClashes();
            });
            settings.connectObject(
                `changed::${TOGGLE_KEY}`,
                () => {
                    this.#logClashes();
                },
                this,
            );
            this.#logClashes();
        } catch (error) {
            this.disable();
            throw error;
        }
    }

    // NOTE: docs/architecture.md section 5.4: meta_display_grab_accelerator (keybindings.c,
    // Mutter 51.2) refuses a keystroke Kompas holds, so a clashing GNOME shortcut goes silent.
    #logClashes(): void {
        if (this.#settings === null || this.#gnomeShortcuts === null) return;
        const own = this.#settings.get_strv(TOGGLE_KEY);
        const bindings = [
            ...this.#gnomeShortcuts.bindings(),
            ...(this.#extensionShortcuts?.bindings() ?? []),
            ...(this.#portalShortcuts?.bindings() ?? []),
        ];
        for (const clash of findClashes(own, bindings)) {
            const id = `${clash.accelerator}\n${clash.source}`;
            if (this.#loggedClashes.has(id)) continue;
            this.#loggedClashes.add(id);
            console.warn(
                logLine(`${clash.accelerator} of ${TOGGLE_KEY} is also bound by ${clash.source}`),
            );
        }
    }

    override disable(): void {
        // A name Kompas failed to register belongs to someone else, so it stays.
        if (this.#shortcutAdded) Main.wm.removeKeybinding(TOGGLE_KEY);
        this.#shortcutAdded = false;
        this.#settings?.disconnectObject(this);
        this.#settings = null;
        this.#gnomeShortcuts?.destroy();
        this.#gnomeShortcuts = null;
        this.#extensionShortcuts?.destroy();
        this.#extensionShortcuts = null;
        this.#portalShortcuts?.destroy();
        this.#portalShortcuts = null;
        this.#loggedClashes.clear();
        this.#popup?.destroy();
        this.#popup = null;
        // NOTE: docs/architecture.md section 7.2: after the popup, which ends its own session.
        this.#paster?.destroy();
        this.#paster = null;
        this.#emptyState?.destroy();
        this.#emptyState = null;
        this.#providers?.destroy();
        this.#providers = null;
        // NOTE: docs/architecture.md section 8.2: closing cancels a pending write, which
        // leaves the old file in place.
        this.#history?.close();
        this.#history = null;
        this.#apps?.destroy();
        this.#apps = null;
    }
}
