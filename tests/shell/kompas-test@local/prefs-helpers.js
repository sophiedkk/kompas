// The preferences window, its dialogs and the keys window, for checks (docs/architecture.md
// section 13.2).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import { KOMPAS_UUID, assert, idle, searchFor, selectResult, sendKey, tapKey, waitFor, withKeyboard, withOpenPopup } from './helpers.js';
import { hasSeatKeyboard } from './paste-helpers.js';

// NOTE: lookup_device_capabilities in src/wayland/meta-wayland-seat.c (Mutter 51.2) gives the
// seat a keyboard only while a keyboard device exists, so one stands in before the window
// opens; without it a fresh device's first keys never reach the window.
export async function withStandInKeyboard(body) {
    await withKeyboard(async (keyboard) => {
        await waitFor('a keyboard on the seat', hasSeatKeyboard);
        await body(keyboard);
    });
}

// The window that has the keys, once the preferences have one.
export async function focusedPrefsWindow() {
    await waitFor('the preferences window to take the focus', () => prefsWindows().some((window) => global.display.focus_window === window), PREFS_LIMIT_MS);
    await idle();
}

function pickColor(x, y) {
    return new Promise((resolve) => {
        const screenshot = new Shell.Screenshot();
        screenshot.pick_color(x, y, (_source, result) => {
            resolve(screenshot.pick_color_finish(result)[1]);
        });
    });
}

// An open dialog dims its window, so the window's own background beside the header is darker
// than the light style's. A frame that shows it has its field focused, which the request
// key that the window emptied a moment earlier does not say.
export async function dialogDrawn() {
    const deadline = GLib.get_monotonic_time() + PREFS_LIMIT_MS * 1000;
    const [window] = prefsWindows();
    const { x, y } = window.get_frame_rect();
    while ((await pickColor(x + 20, y + 60)).red > 235) {
        assert(GLib.get_monotonic_time() < deadline, 'no dialog shows in the preferences window');
        await idle();
    }
}

// The window's own background, as dialogDrawn reads it, before a dialog dims it or after one left.
export async function windowUndimmed() {
    const deadline = GLib.get_monotonic_time() + PREFS_LIMIT_MS * 1000;
    const [window] = prefsWindows();
    const { x, y } = window.get_frame_rect();
    while ((await pickColor(x + 20, y + 60)).red <= 235) {
        assert(GLib.get_monotonic_time() < deadline, 'the preferences window is not drawn undimmed');
        await idle();
    }
}

// A close that arrives while the saved dialog still animates away closes that dialog only, so
// the window gets one until it is gone.
export async function closeAfterDialog() {
    let next = 0;
    await waitFor(
        'the preferences window to close',
        () => {
            if (GLib.get_monotonic_time() > next) {
                next = GLib.get_monotonic_time() + 1_000_000;
                for (const window of prefsWindows()) window.delete(global.display.get_current_time_roundtrip());
            }
            return prefsWindows().length === 0;
        },
        PREFS_LIMIT_MS,
    );
}

const KOMPAS_NAME = 'Kompas';

function callShell(connection, method, parameters, replyType) {
    return new Promise((resolve, reject) => {
        connection.call(
            PREFS_APP,
            '/org/gnome/Shell/Extensions',
            PREFS_APP,
            method,
            parameters,
            replyType === null ? null : new GLib.VariantType(replyType),
            Gio.DBusCallFlags.NONE,
            PREFS_LIMIT_MS,
            null,
            (source, result) => {
                try {
                    resolve(source.call_finish(result));
                } catch (error) {
                    reject(error);
                }
            },
        );
    });
}

// Opens Kompas's preferences, asserts that the window loaded, and closes it after `body`.
export async function withPrefsWindow(body) {
    const connection = Gio.DBus.session;
    await passDisplay(connection);
    await callShell(connection, 'OpenExtensionPrefs', new GLib.Variant('(ssa{sv})', [KOMPAS_UUID, '', {}]), null);
    await waitFor('the preferences window to map', () => prefsWindows().length > 0, PREFS_LIMIT_MS);
    const [window] = prefsWindows();
    try {
        await waitFor('the window title', () => (window.get_title() ?? '') !== '');
        assert(window.get_title() === KOMPAS_NAME, `the preferences window is titled "${window.get_title()}"`);
        await body(window);
    } finally {
        await closePrefsWindows();
    }
}

export const PREFS_ID = 'command:preferences';

export async function runPreferences() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'preferences', PREFS_ID);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, PREFS_ID);
            tapKey(keyboard, Clutter.KEY_Return);
        });
        await waitFor('the popup to close after Enter', () => !target.isOpen);
    });
}

function pressKeysShortcut(keyboard) {
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, Clutter.KEY_question);
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
}

// Ctrl+? is the HIG's shortcut for the dialog.
export async function openKeysByShortcut(keyboard, light = true) {
    await focusedPrefsWindow();
    pressKeysShortcut(keyboard);
    // dialogDrawn reads the light style's dimming.
    if (light) await dialogDrawn();
}

export const PREFS_APP = 'org.gnome.Shell.Extensions';

// The preferences process starts gjs, Gtk and libadwaita, like the window client.
export const PREFS_LIMIT_MS = 30000;

// Calls `seen` before each OpenExtensionPrefs call of the shell process, which still goes out.
// Returns the function that ends it.
export function onPrefsCall(seen) {
    const bus = Gio.DBus.session;
    bus.call = (...args) => {
        if (args[3] === 'OpenExtensionPrefs') seen();
        return Object.getPrototypeOf(bus).call.apply(bus, args);
    };
    return () => {
        delete bus.call;
    };
}

export function prefsWindows() {
    return global
        .get_window_actors()
        .map((actor) => actor.meta_window)
        .filter((window) => window.get_gtk_application_id() === PREFS_APP || window.get_wm_class() === PREFS_APP);
}

export async function closePrefsWindows() {
    for (const window of prefsWindows()) window.delete(global.display.get_current_time_roundtrip());
    await waitFor('the preferences window to close', () => prefsWindows().length === 0, PREFS_LIMIT_MS);
}

// The activated preferences service needs the compositor's display, which a desktop
// session passes to the bus; the harness has no session manager, so the check does.
export function passDisplay(connection) {
    const names = ['WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR'];
    const environment = {};
    for (const name of names) {
        const value = GLib.getenv(name);
        if (value !== null) environment[name] = value;
    }
    return new Promise((resolve, reject) => {
        connection.call(
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'UpdateActivationEnvironment',
            new GLib.Variant('(a{ss})', [environment]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (source, result) => {
                try {
                    source.call_finish(result);
                    resolve();
                } catch (error) {
                    reject(error);
                }
            },
        );
    });
}
