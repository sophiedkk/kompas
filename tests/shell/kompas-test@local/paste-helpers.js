// The stand-in paste targets and what arrives in them (docs/architecture.md section 13.2).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import { CLIENT_LIMIT_MS, assert, describe, tapKey, waitFor, withKeyboard } from './helpers.js';

export const PASTE_ENTRY_APP = 'local.kompas.PasteEntry.desktop';

export const PASTE_TERMINAL_APP = 'local.kompas.PasteTerminal.desktop';

export const PASTE_ENTRY_FILE = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-paste-entry']);

export function readText(path) {
    if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return '';
    const [, bytes] = GLib.file_get_contents(path);
    return new TextDecoder().decode(bytes);
}

export function seatKeyboards() {
    const seat = global.stage.context.get_backend().get_default_seat();
    return seat.list_devices().filter((device) => device.get_device_type() === Clutter.InputDeviceType.KEYBOARD_DEVICE).length;
}

export function hasSeatKeyboard() {
    return seatKeyboards() > 0;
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
