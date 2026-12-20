import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import type GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import type Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { describeThrown } from './lib/contain.js';
import { logLine } from './lib/log.js';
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

/** The part of the shell's `OsdWindowManager` Kompas calls. */
interface OsdWindowManager {
    showOne(monitorIndex: number, icon: Gio.Icon, label: string): void;
}

// TODO(#26): @girs/gnome-shell types Main.osdWindowManager as `any`. _initializeUI in
// js/ui/main.js (tag 51.2) sets it to an OsdWindowManager before extensionManager.init().
// NOTE: OsdWindowManager.showOne in js/ui/osdWindow.js (tag 51.2) hides the level bar when
// no level is given.
function showCopiedMessage(): void {
    const osd = Main.osdWindowManager as OsdWindowManager;
    osd.showOne(
        Main.layoutManager.primaryIndex,
        new Gio.ThemedIcon({ name: 'edit-copy-symbolic' }),
        _('Copied to clipboard'),
    );
}

/**
 * Pastes a result's text into the window that had the focus before the popup opened
 * (docs/architecture.md section 7.2).
 */
export class PasteBack {
    readonly #lifetime = new Gio.Cancellable();
    readonly #pending = new Set<() => void>();
    // Devices whose wait ran out: an event may still be queued, so disable() disposes them.
    readonly #kept = new Set<Clutter.VirtualInputDevice>();

    /** Stores the focus window and creates the virtual keyboard (step 1). */
    begin(): PasteSession {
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
        } catch (error: unknown) {
            console.warn(
                logLine(
                    `paste back: creating the virtual keyboard failed: ${describeThrown(error)}`,
                ),
            );
        }
        return { window, device, seatKeyboard };
    }

    /** The popup closed without a paste. The device sent nothing, so it goes at once (step 6). */
    end(session: PasteSession | null): void {
        session?.device?.run_dispose();
    }

    /** Puts `text` on the clipboard and sends the paste keys once the window has the focus. */
    paste(session: PasteSession | null, text: string): void {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
        const device = session?.device ?? null;
        if (device === null) {
            this.#report({ kind: 'no-device' });
            return;
        }
        const window = session?.window ?? null;
        if (window === null) {
            device.run_dispose();
            this.#report({ kind: 'no-window' });
            return;
        }
        // NOTE: docs/architecture.md section 7.2: with no keyboard of its own, the seat gains
        // one only through Kompas's device, and a client may bind it after the keys arrive.
        if (session?.seatKeyboard !== true) {
            device.run_dispose();
            this.#report({ kind: 'no-keyboard' });
            return;
        }
        const steps = pasteSteps(isTerminal(categoriesOf(window)));
        sendPaste(steps, {
            waitForFocus: () => this.#waitForFocus(window),
            send: (key, pressed) => {
                if (this.#lifetime.is_cancelled()) return;
                device.notify_keyval(
                    GLib.get_monotonic_time(),
                    KEYVALS[key],
                    pressed ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED,
                );
            },
            waitForModifier: (modifier, down) =>
                this.#waitUntil(() => ((modifiers() & MASKS[modifier]) !== 0) === down, null),
        })
            .then((outcome) => {
                // NOTE: docs/architecture.md section 7.2: disable() during a paste drops the
                // device unused, because a key event of it may still be queued.
                if (this.#lifetime.is_cancelled()) return;
                this.#report(outcome);
                if (mayDispose(outcome)) device.run_dispose();
                else this.#kept.add(device);
            })
            .catch((error: unknown) => {
                console.error(logLine(`paste back failed: ${describeThrown(error)}`));
            });
    }

    destroy(): void {
        this.#lifetime.cancel();
        for (const cancel of [...this.#pending]) cancel();
        for (const device of this.#kept) device.run_dispose();
        this.#kept.clear();
    }

    #report(outcome: PasteOutcome): void {
        const line = describeOutcome(outcome, LIMIT_MS);
        if (line !== null) console.warn(logLine(line));
        // NOTE: docs/architecture.md section 7.2: the message carries no copied text.
        if (showsCopiedMessage(outcome)) showCopiedMessage();
    }

    // NOTE: docs/architecture.md section 7.2, step 4: pushModal leaves Mutter's focus window
    // alone, so this resolves at once unless the window lost the focus meanwhile.
    #waitForFocus(window: Meta.Window): Promise<boolean> {
        return this.#waitUntil(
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

    /**
     * Resolves true once `condition` holds, false after LIMIT_MS or on destroy(). It checks on
     * the signal `connect` subscribes to, or else polls. A condition that throws ends the wait.
     */
    // eslint-disable-next-line max-lines-per-function -- TODO(#104): the wait moves to src/lib/wait.ts
    #waitUntil(
        condition: () => boolean,
        connect: ((check: () => void) => () => void) | null,
    ): Promise<boolean> {
        if (this.#lifetime.is_cancelled()) return Promise.resolve(false);
        return new Promise((resolve) => {
            let poll = 0;
            let limit = 0;
            let disconnect: (() => void) | null = null;
            const finish = (met: boolean): void => {
                this.#pending.delete(cancel);
                if (poll !== 0) GLib.source_remove(poll);
                if (limit !== 0) GLib.source_remove(limit);
                poll = 0;
                limit = 0;
                disconnect?.();
                disconnect = null;
                resolve(met);
            };
            const cancel = (): void => {
                finish(false);
            };
            const holds = (): boolean => {
                try {
                    return condition();
                } catch (error: unknown) {
                    console.error(logLine(`paste back wait failed: ${describeThrown(error)}`));
                    finish(false);
                    return false;
                }
            };
            this.#pending.add(cancel);
            if (holds()) {
                finish(true);
                return;
            }
            if (!this.#pending.has(cancel)) return;
            limit = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LIMIT_MS, () => {
                limit = 0;
                finish(false);
                return GLib.SOURCE_REMOVE;
            });
            if (connect !== null) {
                disconnect = connect(() => {
                    if (holds()) finish(true);
                });
            } else {
                poll = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, () => {
                    // finish() must not remove this source while it runs, so the id is
                    // cleared first and restored only when the poll goes on.
                    const id = poll;
                    poll = 0;
                    if (holds()) {
                        finish(true);
                        return GLib.SOURCE_REMOVE;
                    }
                    if (!this.#pending.has(cancel)) return GLib.SOURCE_REMOVE;
                    poll = id;
                    return GLib.SOURCE_CONTINUE;
                });
            }
        });
    }
}
