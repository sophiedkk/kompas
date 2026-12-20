import Clutter from 'gi://Clutter';

import type { ListKey } from './lib/action-list.js';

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

const LIST_KEYS = new Map<number, ListKey>([
    [Clutter.KEY_Up, 'up'],
    [Clutter.KEY_Down, 'down'],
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
    if (symbol === Clutter.KEY_F10) {
        return held(Clutter.ModifierType.SHIFT_MASK) ? 'menu' : undefined;
    }
    return LIST_KEYS.get(symbol);
}
