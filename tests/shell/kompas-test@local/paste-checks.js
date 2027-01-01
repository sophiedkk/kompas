// Checks for paste back (docs/architecture.md section 7.2) and its prototype (#42).
// scripts/test-shell.fish writes both apps; each writes what it received to a file in the
// throwaway home.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { CLIP_ID, CLIP_TERM, CLIP_TEXT, FAST_PROVIDER, providerResultId, resetTestProviders, testProviders } from './fake-providers.js';
import {
    CLIENT_LIMIT_MS,
    SETTLE_MODIFIERS,
    assert,
    clipboardHolds,
    describe,
    focusWindow,
    kompasLogLines,
    listed,
    rowFor,
    say,
    searchFor,
    sendKey,
    sentKeyvals,
    setClipboard,
    settleKeyboard,
    tapKey,
    waitFor,
    windowResultId,
    withCopiedMessage,
    withKeyboard,
    withOpenPopup,
    withoutOsd,
} from './helpers.js';

export const PASTE_ENTRY_APP = 'local.kompas.PasteEntry.desktop';
export const PASTE_TERMINAL_APP = 'local.kompas.PasteTerminal.desktop';
export const PASTE_ENTRY_FILE = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-paste-entry']);
const PASTE_TERMINAL_FILE = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-paste-terminal']);
const PASTE_TEXT = '12.75';
const FOCUS_LIMIT_MS = 1000;
const CTRL_V = [[Clutter.KEY_Control_L], Clutter.KEY_v];
const PASTE_FALLBACK_LINE = 'paste back: the window did not get the focus back';

function readText(path) {
    if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return '';
    const [, bytes] = GLib.file_get_contents(path);
    return new TextDecoder().decode(bytes);
}

// Resolves with the milliseconds until `window` has the focus again, or rejects at the limit.
function waitForFocusWindow(window, limitMs) {
    if (global.display.focus_window === window) return Promise.resolve(0);
    const start = GLib.get_monotonic_time();
    return new Promise((resolve, reject) => {
        let timeoutId = 0;
        const signalId = global.display.connect('notify::focus-window', () => {
            if (global.display.focus_window !== window) return;
            global.display.disconnect(signalId);
            GLib.source_remove(timeoutId);
            resolve((GLib.get_monotonic_time() - start) / 1000);
        });
        timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, limitMs, () => {
            global.display.disconnect(signalId);
            reject(new Error(`${windowResultId(window)} did not get the focus back within ${limitMs} ms`));
            return GLib.SOURCE_REMOVE;
        });
    });
}

function pressCombo(keyboard, [modifiers, keyval]) {
    for (const modifier of modifiers) sendKey(keyboard, modifier, Clutter.KeyState.PRESSED);
    tapKey(keyboard, keyval);
    for (const modifier of [...modifiers].reverse()) sendKey(keyboard, modifier, Clutter.KeyState.RELEASED);
}

export function seatKeyboards() {
    const seat = global.stage.context.get_backend().get_default_seat();
    return seat.list_devices().filter((device) => device.get_device_type() === Clutter.InputDeviceType.KEYBOARD_DEVICE).length;
}

export function hasSeatKeyboard() {
    return seatKeyboards() > 0;
}

// NOTE: lookup_device_capabilities in src/wayland/meta-wayland-seat.c (Mutter 51.2) gives the
// seat a keyboard only while a keyboard device exists. The headless shell has none, so a stand-in
// plays the desktop's physical keyboard; without it a fresh device's keys never reach a client.
async function withSeatKeyboard(body) {
    await withKeyboard(async () => {
        await waitFor('a keyboard on the seat', hasSeatKeyboard);
        await body();
    });
}

// Launches the app and returns its new window once it has the focus. The window is killed
// afterwards: the terminal would ask before it closes with cat still running.
export async function withPasteTarget(appId, body) {
    const app = Shell.AppSystem.get_default().lookup_app(appId);
    assert(app, `${appId} is not installed`);
    const before = new Set(global.display.list_all_windows());
    const isNew = (window) => !before.has(window) && window.get_window_type() === Meta.WindowType.NORMAL;
    app.activate();
    let window = null;
    try {
        await waitFor(`a window of ${appId}`, () => {
            window = global.display.list_all_windows().find(isNew) ?? null;
            return window !== null;
        }, CLIENT_LIMIT_MS);
        await waitFor(`the ${appId} window to take the focus`, () => global.display.focus_window === window, CLIENT_LIMIT_MS);
        await body(window);
    } finally {
        if (window !== null && global.display.list_all_windows().includes(window)) {
            window.kill();
            await waitFor(`the ${appId} window to close`, () => !global.display.list_all_windows().includes(window), CLIENT_LIMIT_MS);
        }
    }
}

export async function arrives(path, before, expected) {
    try {
        await waitFor(`${JSON.stringify(expected)} to arrive`, () => readText(path).slice(before.length) === expected);
    } catch (error) {
        throw new Error(`${describe(error)}; arrived ${JSON.stringify(readText(path).slice(before.length))}`);
    }
}

// Removes the entry's file, so it holds only the text of the check that runs.
export function clearPasteEntryFile() {
    const file = Gio.File.new_for_path(PASTE_ENTRY_FILE);
    if (file.query_exists(null)) file.delete(null);
}

const CLIP_RESULT = providerResultId(FAST_PROVIDER, CLIP_ID);

// NOTE: AnimationsSettings in js/ui/main.js (GNOME Shell 51.2) turns animations off under
// software rendering, as in this harness, unless global.force_animations is set.
async function withAnimations(body) {
    const forced = global.force_animations;
    global.force_animations = true;
    try {
        await waitFor('animations to be on', () => St.Settings.get().enable_animations);
        await body();
    } finally {
        global.force_animations = forced;
    }
}

// Opens the popup over `window`, lists the invented result with clipboardText first and hands
// the popup to `body`.
async function overWindowWithClip(window, body) {
    await focusWindow(window);
    await withOpenPopup(async (target) => {
        await searchFor(target, CLIP_TERM, CLIP_RESULT);
        assert(target.resultIds[0] === CLIP_RESULT, listed(target));
        await body(target);
    });
}

// Paste back through Kompas: Enter on a stand-in keyboard, as a desktop's physical keyboard
// would press it, then Kompas's own keys. The stand-in settles only after Kompas disposed its
// device, so the settle keys never mix with the paste keys.
function pasteThroughKompas(window, arrived) {
    resetTestProviders();
    return enterPastes(window, arrived, (body) => overWindowWithClip(window, body));
}

// The same for any result: `open` opens the popup over `window` with that result selected.
export async function enterPastes(window, arrived, open) {
    await withKeyboard(async (keyboard) => {
        await waitFor('the stand-in keyboard on the seat', hasSeatKeyboard);
        const keyboards = seatKeyboards();
        await open(async (target) => {
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('Enter to close the popup', () => !target.isOpen);
        });
        await arrived();
        await waitFor('Kompas to dispose its keyboard after the paste', () => seatKeyboards() === keyboards);
    });
}

// Section 7.2: a popup over the overview closes before the overview does, and the overview
// keeps its grab until its closing animation ends, so the keys wait for that.
async function pasteFromOverview() {
    clearPasteEntryFile();
    await withPasteTarget(PASTE_ENTRY_APP, async (window) => {
        await withAnimations(async () => {
            resetTestProviders();
            try {
                await withoutOsd(() =>
                    enterPastes(window, () => arrives(PASTE_ENTRY_FILE, '', CLIP_TEXT), async (body) => {
                        await focusWindow(window);
                        Main.overview.show();
                        await waitFor('the overview to show', () => Main.overview.visible && !Main.overview.animationInProgress);
                        await overWindowWithClip(window, body);
                    }),
                );
            } finally {
                Main.overview.hide();
                await waitFor('the overview to hide', () => !Main.overview.visible);
            }
        });
    });
}

// Section 7.2: Ctrl+V into a Gtk 4 text field, without an ActivateResult call or an OSD.
async function pasteGtkEntry() {
    clearPasteEntryFile();
    await withPasteTarget(PASTE_ENTRY_APP, async (window) => {
        await withoutOsd(() => pasteThroughKompas(window, () => arrives(PASTE_ENTRY_FILE, '', CLIP_TEXT)));
        assert(testProviders.fast.activated.length === 0, 'paste back called ActivateResult');
    });
}

// Section 7.2: the terminal rule reads the TerminalEmulator category of the window's app;
// Ctrl+V would deliver 0x16 instead of the text (paste-terminal-ctrl-v). A paste shows no OSD.
async function pasteTerminal() {
    await withPasteTarget(PASTE_TERMINAL_APP, async (window) => {
        const app = Shell.WindowTracker.get_default().get_window_app(window);
        const categories = app?.get_app_info()?.get_categories() ?? '';
        assert(categories.split(';').includes('TerminalEmulator'), `the terminal window's app ${app?.get_id()} has the categories ${categories}`);
        const before = readText(PASTE_TERMINAL_FILE);
        await withoutOsd(() => pasteThroughKompas(window, () => arrives(PASTE_TERMINAL_FILE, before, CLIP_TEXT)));
    });
}

// Section 7.2: a seat with no keyboard of its own gains one only through Kompas's device, and
// a client may bind it after the keys arrive, so Kompas leaves the text on the clipboard and
// says so in an OSD.
async function pasteNoSeatKeyboard() {
    clearPasteEntryFile();
    await withPasteTarget(PASTE_ENTRY_APP, async (window) => {
        await waitFor('no keyboard on the seat', () => !hasSeatKeyboard());
        resetTestProviders();
        const before = kompasLogLines('the seat had no keyboard of its own');
        await withCopiedMessage(CLIP_TEXT, () =>
            overWindowWithClip(window, (target) => {
                rowFor(target, CLIP_RESULT).emit('clicked', 1);
                assert(!target.isOpen, 'popup is still open after activating a result');
            }),
        );
        await waitFor('a Kompas log line for the seat without a keyboard', () => kompasLogLines('the seat had no keyboard of its own') > before);
        assert(kompasLogLines(CLIP_TEXT) === 0, 'a Kompas log line carries the clipboard text');
        await clipboardHolds(CLIP_TEXT);
        await waitFor('Kompas to dispose its keyboard', () => !hasSeatKeyboard());
        assert(readText(PASTE_ENTRY_FILE) === '', 'keys reached the window from a seat without a keyboard');
    });
}

// Section 7.2: the window closes while the popup is open: Kompas sends no keys, leaves the
// text on the clipboard, says so in an OSD and logs the reason without the text.
async function pasteFallback() {
    clearPasteEntryFile();
    const before = kompasLogLines(PASTE_FALLBACK_LINE);
    setClipboard('kompas-test placeholder');
    // The stand-in keyboard keeps the seat-keyboard fallback out of the way of the focus one.
    await withSeatKeyboard(() =>
        withPasteTarget(PASTE_ENTRY_APP, async (window) => {
            resetTestProviders();
            await withCopiedMessage(CLIP_TEXT, () =>
                overWindowWithClip(window, async (target) => {
                    window.kill();
                    await waitFor('the paste entry window to close', () => !global.display.list_all_windows().includes(window), CLIENT_LIMIT_MS);
                    rowFor(target, CLIP_RESULT).emit('clicked', 1);
                    assert(!target.isOpen, 'popup is still open after activating a result');
                }),
            );
            await waitFor('a Kompas log line for the paste fallback', () => kompasLogLines(PASTE_FALLBACK_LINE) > before);
            await clipboardHolds(CLIP_TEXT);
            assert(kompasLogLines(CLIP_TEXT) === 0, 'a Kompas log line carries the clipboard text');
        }),
    );
}

// The sequence of section 7.2: clipboard, close, focus back, then the keys from a new device.
async function pasteBack(window, text, combo) {
    await focusWindow(window);
    await withOpenPopup(() => setClipboard(text));
    // NOTE: pushModal in js/ui/main.js (tag 51.2) grabs the stage and leaves Mutter's focus
    // window alone, so this resolves at once; the limit covers a window that lost the focus.
    const ms = await waitForFocusWindow(window, FOCUS_LIMIT_MS);
    say(`MEASURE paste focus back after ${ms.toFixed(1)} ms`);
    await withKeyboard(async (keyboard) => {
        pressCombo(keyboard, combo);
    });
}

// Section 7.2: Ctrl+V in a terminal sends the control character 0x16 to the program, never
// the clipboard.
async function pasteTerminalCtrlV() {
    await withSeatKeyboard(() =>
        withPasteTarget(PASTE_TERMINAL_APP, async (window) => {
            const before = readText(PASTE_TERMINAL_FILE);
            await pasteBack(window, PASTE_TEXT, CTRL_V);
            await arrives(PASTE_TERMINAL_FILE, before, '\u0016');
        }),
    );
}

// Section 7.2: a keyboard that sent both settle modifiers cannot be settled, and says so. This
// device sent no event, so disposing it right away is safe.
async function settleNeedsFreeModifier() {
    const seat = global.stage.context.get_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    try {
        sentKeyvals.set(keyboard, new Set(SETTLE_MODIFIERS.map(([keyval]) => keyval)));
        let message = null;
        try {
            await settleKeyboard(keyboard);
        } catch (error) {
            message = describe(error);
        }
        assert(message?.includes('sent every settle modifier'), `settleKeyboard gave ${message}`);
    } finally {
        keyboard.run_dispose();
    }
}

export const pasteChecks = [
    ['paste-gtk-entry', pasteGtkEntry],
    ['paste-from-overview', pasteFromOverview],
    ['paste-terminal', pasteTerminal],
    ['paste-no-seat-keyboard', pasteNoSeatKeyboard],
    ['paste-fallback', pasteFallback],
    ['paste-terminal-ctrl-v', pasteTerminalCtrlV],
    ['settle-needs-free-modifier', settleNeedsFreeModifier],
];
