import Clutter from 'gi://Clutter';

import type { ListKey } from './lib/action-list.js';
import type { ArrowKey } from './lib/icon-keys.js';

// TODO(#26): @girs types get_current_event as non-null, but it returns NULL when no event
// is being handled (clutter-event.c, Mutter 51.2).
function currentEvent(): Clutter.Event | null {
    return Clutter.get_current_event();
}

// NOTE: AppIcon.activate in js/ui/appDisplay.js (tag 51.2) reads Ctrl from the current
// event the same way, for a key press and a click alike.
function held(modifier: Clutter.ModifierType): boolean {
    const event = currentEvent();
    return event !== null && (event.get_state() & modifier) !== 0;
}

export function ctrlHeld(): boolean {
    return held(Clutter.ModifierType.CONTROL_MASK);
}

// NOTE: Mutter marks an autorepeated key with CLUTTER_EVENT_FLAG_REPEATED
// (meta_seat_impl_notify_key_in_impl, src/backends/native/meta-seat-impl.c, Mutter 51.2).
function keyRepeated(): boolean {
    const event = currentEvent();
    return event !== null && (event.get_flags() & Clutter.EventFlags.FLAG_REPEATED) !== 0;
}

// Shift, Ctrl, Alt and Super, which arrives as Mod4 or the virtual Super mask. Caps Lock
// and Num Lock are no part of it.
const MODIFIERS: Clutter.ModifierType =
    Clutter.ModifierType.SHIFT_MASK |
    Clutter.ModifierType.CONTROL_MASK |
    Clutter.ModifierType.MOD1_MASK |
    Clutter.ModifierType.MOD4_MASK |
    Clutter.ModifierType.SUPER_MASK;

export function modifierHeld(): boolean {
    return held(MODIFIERS);
}

const ARROW_KEYS = new Map<number, ArrowKey>([
    [Clutter.KEY_Up, 'up'],
    [Clutter.KEY_KP_Up, 'up'],
    [Clutter.KEY_Down, 'down'],
    [Clutter.KEY_KP_Down, 'down'],
    [Clutter.KEY_Left, 'left'],
    [Clutter.KEY_KP_Left, 'left'],
    [Clutter.KEY_Right, 'right'],
    [Clutter.KEY_KP_Right, 'right'],
]);

export function arrowKey(symbol: number): ArrowKey | undefined {
    return ARROW_KEYS.get(symbol);
}

const LIST_KEYS = new Map<number, ListKey>([
    [Clutter.KEY_Up, 'up'],
    [Clutter.KEY_KP_Up, 'up'],
    [Clutter.KEY_Down, 'down'],
    [Clutter.KEY_KP_Down, 'down'],
    [Clutter.KEY_Return, 'enter'],
    [Clutter.KEY_KP_Enter, 'enter'],
    [Clutter.KEY_ISO_Enter, 'enter'],
    [Clutter.KEY_Tab, 'tab'],
    [Clutter.KEY_KP_Tab, 'tab'],
    [Clutter.KEY_ISO_Left_Tab, 'tab'],
    [Clutter.KEY_Menu, 'menu'],
    [Clutter.KEY_Escape, 'escape'],
]);

// NOTE: the HIG maps a context menu to Menu and Shift+F10
// (https://developer.gnome.org/hig/guidelines/keyboard.html); F10 alone passes through.
export function listKey(symbol: number): ListKey | undefined {
    // NOTE: docs/architecture.md section 5.9: F9 is the HIG's key for a side pane; with a
    // modifier held it does nothing, and Caps Lock and Num Lock don't count.
    if (symbol === Clutter.KEY_F9) return modifierHeld() ? undefined : 'preview';
    if (symbol === Clutter.KEY_F10) {
        return held(Clutter.ModifierType.SHIFT_MASK) ? 'menu' : undefined;
    }
    return LIST_KEYS.get(symbol);
}

// NOTE: docs/architecture.md section 10.12: in the clipboard view, Escape in the results
// and a new press of Backspace in an empty entry go back to the normal search.
export function leavesView(symbol: number, entryText: string): boolean {
    if (symbol === Clutter.KEY_Escape) return true;
    return symbol === Clutter.KEY_BackSpace && entryText === '' && !keyRepeated();
}
