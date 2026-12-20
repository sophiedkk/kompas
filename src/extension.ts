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
import { UndoList } from './lib/undo.js';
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
    readonly #undo = new UndoList((message) => {
        console.error(logLine(message));
    });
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

    override enable(): void {
        // NOTE: _callExtensionEnable in js/ui/extensionSystem.js (tag 51.2) never calls
        // disable() after enable() throws, so enable() releases its own partial work.
        try {
            this.#enableSteps();
        } catch (error) {
            this.#undo.runAll();
            throw error;
        }
    }

    #enableSteps(): void {
        const undo = this.#undo;
        const apps = new AppSource();
        undo.add('apps', () => {
            apps.destroy();
        });
        const providers = new ProviderSource();
        undo.add('providers', () => {
            providers.destroy();
        });
        const history = this.#openHistory();
        const settings = this.getSettings();
        this.#settings = settings;
        undo.add('settings', () => {
            this.#settings = null;
            this.#loggedClashes.clear();
        });
        const paster = new PasteBack();
        undo.add('paste back', () => {
            paster.destroy();
        });
        const windows = new WindowSource();
        const emptyState = new EmptyStateSource(settings, apps, windows, history);
        undo.add('empty state', () => {
            emptyState.destroy();
        });
        const popup = new Popup(
            new CombinedSource({
                apps,
                windows,
                providers,
                picks: history,
                emptyState,
                maxResults: () => settings.get_uint(MAX_RESULTS_KEY),
            }),
            paster,
            () => popupSize(settings.get_uint(POPUP_WIDTH_KEY), settings.get_uint(LIST_ROWS_KEY)),
        );
        this.#popup = popup;
        undo.add('popup', () => {
            this.#popup = null;
            popup.destroy();
        });
        this.#addShortcut(settings);
        this.#watchClashes(settings);
        this.#logClashes();
    }

    #openHistory(): HistoryStore {
        const history = new HistoryStore(new GioHistoryFile(), {
            warn: (message) => {
                console.warn(logLine(message));
            },
            error: (message) => {
                console.error(logLine(message));
            },
        });
        // NOTE: docs/architecture.md section 8.2: closing cancels a pending write, which
        // leaves the old file in place.
        this.#undo.add('pick history', () => {
            history.close();
        });
        // load() handles its own failures; this catch only keeps the promise handled.
        history.load().catch(() => {
            console.error(logLine('pick history: loading failed'));
        });
        return history;
    }

    #addShortcut(settings: Gio.Settings): void {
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
        // A name Kompas failed to register belongs to someone else, so it stays.
        if (action === none) {
            console.warn(
                logLine(`${TOGGLE_KEY} is already registered; running without a shortcut`),
            );
            return;
        }
        this.#undo.add('shortcut', () => {
            Main.wm.removeKeybinding(TOGGLE_KEY);
        });
    }

    #watchClashes(settings: Gio.Settings): void {
        const undo = this.#undo;
        const check = (): void => {
            this.#logClashes();
        };
        const gnome = new GnomeShortcuts(check);
        this.#gnomeShortcuts = gnome;
        undo.add('GNOME shortcuts', () => {
            this.#gnomeShortcuts = null;
            gnome.destroy();
        });
        const extensions = new ExtensionShortcuts(this.uuid, check);
        this.#extensionShortcuts = extensions;
        undo.add('extension shortcuts', () => {
            this.#extensionShortcuts = null;
            extensions.destroy();
        });
        const portal = new PortalShortcuts(check);
        this.#portalShortcuts = portal;
        undo.add('portal shortcuts', () => {
            this.#portalShortcuts = null;
            portal.destroy();
        });
        settings.connectObject(`changed::${TOGGLE_KEY}`, check, this);
        undo.add('settings signal', () => {
            settings.disconnectObject(this);
        });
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
        this.#undo.runAll();
    }
}
