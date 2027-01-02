import Clutter from 'gi://Clutter';

import type { ListKey } from './lib/action-list.js';
import type { ArrowKey } from './lib/icon-keys.js';
import { letterMove } from './lib/letter-keys.js';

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
export function keyRepeated(): boolean {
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

const CTRL_OR_SHIFT: Clutter.ModifierType =
    Clutter.ModifierType.SHIFT_MASK | Clutter.ModifierType.CONTROL_MASK;

export function modifierHeld(): boolean {
    return held(MODIFIERS);
}

// NOTE: as js/ui/searchController.js (tag 51.2), `has_preedit()` means composing; a key the input
// method hands back carries FLAG_INPUT_METHOD (clutter-input-method.c, Mutter 51.2).
/** Whether the key being pressed over `text` is still the input method's (section 5.14). */
export function inputMethodsKey(text: Clutter.Text): boolean {
    if (!text.has_preedit()) return false;
    const flags = currentEvent()?.get_flags() ?? 0;
    return (flags & Clutter.EventFlags.FLAG_INPUT_METHOD) === 0;
}

/**
 * The symbol of the key being pressed, as the popup reads it: Ctrl+N and Ctrl+P are Down and
 * Up (docs/architecture.md section 5.6).
 */
export function pressedSymbol(keys: Clutter.KeyController): number {
    const [, symbol, code] = keys.get_key();
    if (!ctrlHeld() || held(MODIFIERS & ~Clutter.ModifierType.CONTROL_MASK)) return symbol;
    const move = letterMove(String.fromCodePoint(Clutter.keysym_to_unicode(symbol)), code);
    if (move === null) return symbol;
    return move === 'down' ? Clutter.KEY_Down : Clutter.KEY_Up;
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

// NOTE: docs/architecture.md section 5.6: with a modifier held these do nothing in the list.
// Caps Lock and Num Lock don't count.
const BARE_KEYS = new Map<number, ListKey>([
    [Clutter.KEY_F9, 'preview'],
    [Clutter.KEY_Page_Up, 'page-up'],
    [Clutter.KEY_KP_Page_Up, 'page-up'],
    [Clutter.KEY_Page_Down, 'page-down'],
    [Clutter.KEY_KP_Page_Down, 'page-down'],
]);

// NOTE: the HIG opens preferences with Ctrl+, and the keyboard shortcuts with Ctrl+?
// (https://developer.gnome.org/hig/reference/keyboard.html). Shift is free, as `?` needs it on
// many layouts and the key symbol already tells which character was typed.
const CTRL_KEYS = new Map<number, ListKey>([
    [Clutter.KEY_comma, 'preferences'],
    [Clutter.KEY_question, 'shortcuts'],
]);

function onlyCtrl(): boolean {
    return ctrlHeld() && !held(MODIFIERS & ~CTRL_OR_SHIFT);
}

// NOTE: the HIG maps a context menu to Menu and Shift+F10
// (https://developer.gnome.org/hig/guidelines/keyboard.html); F10 alone passes through.
export function listKey(symbol: number): ListKey | undefined {
    // NOTE: docs/architecture.md section 5.9: F9 is the HIG's key for a side pane.
    const bare = BARE_KEYS.get(symbol);
    if (bare !== undefined) return modifierHeld() ? undefined : bare;
    const withCtrl = CTRL_KEYS.get(symbol);
    if (withCtrl !== undefined) return onlyCtrl() ? withCtrl : undefined;
    if (symbol === Clutter.KEY_F10) {
        return held(Clutter.ModifierType.SHIFT_MASK) ? 'menu' : undefined;
    }
    return LIST_KEYS.get(symbol);
}
