import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { type ActionId, chosenAction, type ForgetAction } from './lib/actions.js';
import { contained } from './lib/contain.js';
import { type Hotkey, parseHotkeyEntries, readHotkeys } from './lib/hotkeys.js';
import { error, warn } from './lib/log.js';
import { HOTKEY_SLOTS, HOTKEYS_KEY } from './lib/settings.js';
import { chooseMonitor } from './monitor.js';
import { UndoList } from './lib/undo.js';
import { showOsd } from './osd.js';
import { tellScriptProblem } from './script-messages.js';
import type { PasteBack } from './paste-back.js';
import type { Engine, ResultItem } from './result.js';
import { runAction } from './run-action.js';

/** What a hotkey needs: the settings, the query engine and the paste back. */
export interface HotkeyParts {
    readonly settings: Gio.Settings;
    readonly engine: Pick<Engine, 'resolve'>;
    readonly paster: PasteBack;
}

/**
 * Registers the ten hotkey slots and runs the default action of a slot's result
 * (docs/architecture.md section 10.10). `destroy()` releases the slots.
 */
export class Hotkeys {
    readonly #settings: Gio.Settings;
    readonly #engine: Pick<Engine, 'resolve'>;
    readonly #paster: PasteBack;
    readonly #undo = new UndoList(error);

    constructor({ settings, engine, paster }: HotkeyParts) {
        this.#settings = settings;
        this.#engine = engine;
        this.#paster = paster;
        // The caller registers destroy() only once the constructor returned.
        try {
            for (const slot of HOTKEY_SLOTS) this.#register(slot);
        } catch (thrown) {
            this.destroy();
            throw thrown;
        }
    }

    destroy(): void {
        this.#undo.runAll();
    }

    #register(slot: string): void {
        // NOTE: docs/architecture.md section 10.10: without POPUP in the modes a hotkey does
        // nothing while the popup is open (_filterKeybinding, js/ui/windowManager.js, 51.2).
        const action = Main.wm.addKeybinding(
            slot,
            this.#settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => {
                contained(
                    `hotkey ${slot}`,
                    () => {
                        this.#run(slot);
                    },
                    undefined,
                    error,
                );
            },
        );
        const none: number = Meta.KeyBindingAction.NONE;
        // A name Kompas failed to register belongs to someone else, so it stays.
        if (action === none) {
            warn(`${slot} is already registered; running without it`);
            return;
        }
        this.#undo.add(slot, () => {
            Main.wm.removeKeybinding(slot);
        });
    }

    #hotkeyOfSlot(slot: string): Hotkey | undefined {
        const value: unknown = this.#settings.get_value(HOTKEYS_KEY).deepUnpack();
        const { hotkeys, skipped } = readHotkeys(parseHotkeyEntries(value));
        // A count only: a name is the user's own.
        if (skipped > 0) warn(`hotkeys: skipped ${String(skipped)} invalid hotkeys`);
        return hotkeys.find((hotkey) => hotkey.slot === slot);
    }

    #run(slot: string): void {
        this.#paster.cancelHeld();
        // NOTE: docs/architecture.md section 5.3: a hotkey's messages follow the rule too.
        chooseMonitor();
        const hotkey = this.#hotkeyOfSlot(slot);
        const item = hotkey === undefined ? null : this.#engine.resolve(hotkey.id);
        const action = item === null ? null : chosenAction(item.actions, false);
        if (item === null || action === null) {
            showOsd(
                new Gio.ThemedIcon({ name: 'input-keyboard-symbolic' }),
                _("This shortcut's result is no longer available"),
            );
            return;
        }
        // NOTE: docs/architecture.md section 10.14: a hotkey never opens what can approve.
        if (action === 'approve-script') {
            tellScriptProblem('needs-approval');
            return;
        }
        this.#activate(item, action);
    }

    // Not recorded: the history keys a pick by its query, and a hotkey has none.
    #activate(item: ResultItem, action: Exclude<ActionId, ForgetAction>): void {
        const paster = this.#paster;
        // NOTE: docs/architecture.md section 10.10: the session starts before the overview
        // hides, and only for a result that pastes.
        const session = action === 'paste' ? paster.begin() : null;
        runAction(item, action, {
            paster: {
                paste: (taken, content, options) => {
                    paster.pasteWhenReleased(taken, content, options);
                },
                end: (unused) => {
                    paster.end(unused);
                },
            },
            session,
            close: () => {
                Main.overview.hide();
            },
        });
    }
}
