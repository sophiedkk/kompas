// Bound hotkeys, for checks (docs/architecture.md section 13.2).

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import { sendKey, settings, tapKey, waitFor } from './helpers.js';

export const SLOT_COUNT = 10;

export const slotKey = (number) => `kompas-hotkey-${number}`;

// A key of the hotkeys: its keyval, its xkb keycode (linux/input-event-codes.h plus 8) and the
// accelerator it makes with Ctrl and Super.
export const J = { keyval: Clutter.KEY_j, keycode: 36 + 8, keys: '<Control><Super>j' };

export const K = { keyval: Clutter.KEY_k, keycode: 37 + 8, keys: '<Control><Super>k' };

const CTRL_SUPER = Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD4_MASK;

export function setHotkeys(entries) {
    settings().set_value('hotkeys', new GLib.Variant('a(sss)', entries));
}

function resolvesAs(key) {
    return global.display.get_keybinding_action(key.keycode, CTRL_SUPER);
}

// NOTE: docs/architecture.md section 13.2: Mutter rebuilds its binding table on an idle, so a
// press right after a slot changed finds no handler.
export function waitForBinding(key, live = true) {
    return waitFor(`${key.keys} to be ${live ? 'bound' : 'free'}`, () => (resolvesAs(key) !== Meta.KeyBindingAction.NONE) === live);
}

export function clearSlots() {
    for (let number = 1; number <= SLOT_COUNT; number++) settings().reset(slotKey(number));
    settings().reset('hotkeys');
}

// Binds each [slot number, id, name, key] while `body` runs, then empties every slot.
export async function withHotkeys(hotkeys, body) {
    try {
        setHotkeys(hotkeys.map(([number, id, name]) => [slotKey(number), id, name]));
        for (const [number, , , key] of hotkeys) settings().set_strv(slotKey(number), [key.keys]);
        for (const [, , , key] of hotkeys) await waitForBinding(key);
        await body();
    } finally {
        clearSlots();
        for (const key of [J, K]) await waitForBinding(key, false);
    }
}

export function holdSuper(keyboard) {
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
}

export function releaseSuper(keyboard) {
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
}

export function ctrlTap(keyboard, keyval) {
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, keyval);
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
}

export function pressHotkey(keyboard, key) {
    holdSuper(keyboard);
    ctrlTap(keyboard, key.keyval);
    releaseSuper(keyboard);
}
