import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import type GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import type Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { type ClipboardContent, setClipboard, type WriteOptions } from './clipboard.js';
import { describeThrown } from './lib/contain.js';
import { error, warn } from './lib/log.js';
import {
    describeOutcome,
    isTerminal,
    type Modifier,
    mayDispose,
    type PasteKey,
    type PasteOutcome,
    pasteSteps,
    sendPaste,
    showsCopiedMessage,
} from './lib/paste.js';
import { Waits } from './lib/wait.js';
import { showOsd } from './osd.js';
import { glibWaitHost } from './wait-host.js';

/** What the popup stores when it opens, for a paste after it closes (section 7.2, step 1). */
export interface PasteSession {
    readonly window: Meta.Window | null;
    readonly device: Clutter.VirtualInputDevice | null;
    /** Whether the seat had a keyboard before Kompas created its own device. */
    readonly seatKeyboard: boolean;
}

// NOTE: docs/architecture.md section 7.2: each wait has a limit of 250 ms. The seat state
// has no signal, so it is polled every 10 ms. No specification governs either: our own design.
const LIMIT_MS = 250;
const POLL_MS = 10;
// NOTE: docs/architecture.md section 10.10 sets the limit for the keys of a hotkey to go up.
// No specification governs it: our own design.
const HELD_LIMIT_MS = 1000;

const KEYVALS: Record<PasteKey, number> = {
    control: Clutter.KEY_Control_L,
    shift: Clutter.KEY_Shift_L,
    v: Clutter.KEY_v,
};

const MASKS: Record<Modifier, number> = {
    control: Clutter.ModifierType.CONTROL_MASK,
    shift: Clutter.ModifierType.SHIFT_MASK,
};

// TODO(#26): @girs types these as non-null, but Mutter has no focus window while nothing has
// the focus (display.c, Mutter 51.2), the tracker knows no app for some windows, and a
// window-backed app has no app info (shell-window-tracker.c and shell-app.c, tag 51.2).
function focusWindow(): Meta.Window | null {
    return global.display.focus_window;
}

function appOf(window: Meta.Window): Shell.App | null {
    return Shell.WindowTracker.get_default().get_window_app(window);
}

function appInfoOf(app: Shell.App): GioUnix.DesktopAppInfo | null {
    return app.get_app_info();
}

function categoriesOf(window: Meta.Window): string | null {
    const app = appOf(window);
    const info = app === null ? null : appInfoOf(app);
    return info === null ? null : info.get_categories();
}

function modifiers(): number {
    return global.get_pointer()[2];
}

// NOTE: meta_xkb_translate_modifiers (src/backends/native/meta-xkb-utils.c, Mutter 51.2) gives
// the effective xkb modifiers, where Alt is Mod1 and Super is Mod4.
function holdsModifier(): boolean {
    const mask =
        Clutter.ModifierType.SHIFT_MASK |
        Clutter.ModifierType.CONTROL_MASK |
        Clutter.ModifierType.MOD1_MASK |
        Clutter.ModifierType.MOD4_MASK |
        Clutter.ModifierType.SUPER_MASK;
    return (modifiers() & mask) !== 0;
}

/** The wait of a hotkey's paste for its keys, and the device it would send with. */
interface HeldWait {
    readonly waits: Waits;
    readonly device: Clutter.VirtualInputDevice;
}

// TODO(#26): @girs types Main.actionMode as the constant NONE, while pushModal and popModal
// assign every mode to it (js/ui/main.js, tag 51.2).
function inNormalMode(): boolean {
    const mode: number = Main.actionMode;
    return mode === (Shell.ActionMode.NORMAL as number);
}

/** A session that can take keys, with its parts narrowed. */
interface Target {
    readonly window: Meta.Window;
    readonly device: Clutter.VirtualInputDevice;
}

// NOTE: docs/architecture.md section 7.2: the message carries no copied text.
function showCopiedMessage(): void {
    showOsd(new Gio.ThemedIcon({ name: 'edit-copy-symbolic' }), _('Copied to clipboard'));
}

/**
 * Pastes a result's text into the window that had the focus before the popup opened
 * (docs/architecture.md section 7.2).
 */
export class PasteBack {
    readonly #lifetime = new Gio.Cancellable();
    readonly #waits = new Waits(glibWaitHost('paste back'), { limitMs: LIMIT_MS, pollMs: POLL_MS });
    // Devices whose wait ran out: an event may still be queued, so disable() disposes them.
    readonly #kept = new Set<Clutter.VirtualInputDevice>();
    #held: HeldWait | null = null;

    /** Stores the focus window and creates the virtual keyboard (step 1). */
    begin(): PasteSession {
        // NOTE: docs/architecture.md section 10.10: opening the popup and another hotkey
        // cancel the wait, and each starts a session.
        this.cancelHeld();
        const window = focusWindow();
        let device: Clutter.VirtualInputDevice | null = null;
        let seatKeyboard = false;
        try {
            // NOTE: js/ui/keyboard.js (tag 51.2) creates the on-screen keyboard's device on
            // the default seat the same way.
            const seat = global.stage.context.get_backend().get_default_seat();
            seatKeyboard = seat
                .list_devices()
                .some(
                    (input) => input.get_device_type() === Clutter.InputDeviceType.KEYBOARD_DEVICE,
                );
            device = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        } catch (thrown: unknown) {
            warn(`paste back: creating the virtual keyboard failed: ${describeThrown(thrown)}`);
        }
        return { window, device, seatKeyboard };
    }

    /** The popup closed without a paste. The device sent nothing, so it goes at once (step 6). */
    end(session: PasteSession | null): void {
        session?.device?.run_dispose();
    }

    /**
     * Puts `content` on the clipboard and sends the paste keys once the window has the focus.
     * From a popup over the overview it waits as `pasteWhenReleased` does.
     */
    paste(session: PasteSession | null, content: ClipboardContent, options?: WriteOptions): void {
        // The popup is closed, and the overview still holds the grab that would take the keys.
        if (Main.overview.visible) {
            this.pasteWhenReleased(session, content, options);
            return;
        }
        setClipboard(content, options);
        const target = this.#target(session, content);
        if (target !== null) this.#send(target, null);
    }

    /**
     * A paste from a hotkey (docs/architecture.md section 10.10) or over the overview (section
     * 7.2): as `paste`, once no modifier is down and the overview is closed.
     */
    pasteWhenReleased(
        session: PasteSession | null,
        content: ClipboardContent,
        options?: WriteOptions,
    ): void {
        setClipboard(content, options);
        const target = this.#target(session, content);
        if (target === null) return;
        this.cancelHeld();
        const waits = new Waits(glibWaitHost('paste back'), {
            limitMs: HELD_LIMIT_MS,
            pollMs: POLL_MS,
        });
        this.#held = { waits, device: target.device };
        // NOTE: _syncGrab in js/ui/overview.js (GNOME Shell 51.2) keeps the grab until the
        // closing animation ends, and a grabbed stage gets the keys (src/core/events.c,
        // Mutter 51.2).
        waits
            .until(() => !holdsModifier() && !Main.overview.visible, null)
            .then((released) => {
                // cancelHeld() ended this wait and disposed the device.
                if (this.#held?.waits !== waits) return;
                this.#held = null;
                if (released) {
                    this.#send(target, inNormalMode);
                    return;
                }
                target.device.run_dispose();
                this.#report({ kind: 'modifiers-held', limitMs: HELD_LIMIT_MS });
            })
            .catch((thrown: unknown) => {
                error(`paste back failed: ${describeThrown(thrown)}`);
            });
    }

    /** Ends the wait of a hotkey's paste, which sends nothing then. */
    cancelHeld(): void {
        const held = this.#held;
        if (held === null) return;
        this.#held = null;
        held.waits.cancelAll();
        // It sent no key, so it goes at once (section 7.2, step 6).
        held.device.run_dispose();
    }

    // What the keys go to, or null after a fallback of section 7.2, which is reported.
    #target(session: PasteSession | null, content: ClipboardContent): Target | null {
        const device = session?.device ?? null;
        if (device === null) {
            this.#report({ kind: 'no-device' });
            return null;
        }
        const window = session?.window ?? null;
        if (window === null) {
            device.run_dispose();
            this.#report({ kind: 'no-window' });
            return null;
        }
        // NOTE: docs/architecture.md section 7.2: with no keyboard of its own, the seat gains
        // one only through Kompas's device, and a client may bind it after the keys arrive.
        if (session?.seatKeyboard !== true) {
            device.run_dispose();
            this.#report({ kind: 'no-keyboard' });
            return null;
        }
        if (typeof content !== 'string' && isTerminal(categoriesOf(window))) {
            device.run_dispose();
            this.#report({ kind: 'image-terminal' });
            return null;
        }
        return { window, device };
    }

    #send({ window, device }: Target, mayPress: (() => boolean) | null): void {
        const steps = pasteSteps(isTerminal(categoriesOf(window)));
        sendPaste(steps, {
            waitForFocus: () => this.#waitForFocus(window),
            ...(mayPress === null ? {} : { mayPress }),
            send: (key, pressed) => {
                if (this.#lifetime.is_cancelled()) return;
                device.notify_keyval(
                    GLib.get_monotonic_time(),
                    KEYVALS[key],
                    pressed ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED,
                );
            },
            waitForModifier: (modifier, down) =>
                this.#waits.until(() => ((modifiers() & MASKS[modifier]) !== 0) === down, null),
        })
            .then((outcome) => {
                // NOTE: docs/architecture.md section 7.2: disable() during a paste drops the
                // device unused, because a key event of it may still be queued.
                if (this.#lifetime.is_cancelled()) return;
                this.#report(outcome);
                if (mayDispose(outcome)) device.run_dispose();
                else this.#kept.add(device);
            })
            .catch((thrown: unknown) => {
                error(`paste back failed: ${describeThrown(thrown)}`);
            });
    }

    destroy(): void {
        this.cancelHeld();
        this.#lifetime.cancel();
        this.#waits.cancelAll();
        for (const device of this.#kept) device.run_dispose();
        this.#kept.clear();
    }

    #report(outcome: PasteOutcome): void {
        const line = describeOutcome(outcome, LIMIT_MS);
        if (line !== null) warn(line);
        if (showsCopiedMessage(outcome)) showCopiedMessage();
    }

    // NOTE: docs/architecture.md section 7.2, step 4: pushModal leaves Mutter's focus window
    // alone, so this resolves at once unless the window lost the focus meanwhile.
    #waitForFocus(window: Meta.Window): Promise<boolean> {
        return this.#waits.until(
            () => focusWindow() === window,
            (check) => {
                const tracker = {};
                global.display.connectObject('notify::focus-window', check, tracker);
                return () => {
                    global.display.disconnectObject(tracker);
                };
            },
        );
    }
}
