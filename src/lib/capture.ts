import { normalizeAccelerator } from './accelerator.js';

/** The modifiers held with a key press, after the lock modifiers are dropped. */
export type HeldModifiers = 'none' | 'shift' | 'other';

/** One key press in the shortcut dialog, as the preferences window reads it from GTK. */
export interface KeyPress {
    /** The press is a modifier key on its own, such as Super_L. */
    readonly isModifier: boolean;
    /** The GDK name of the lowercase key, such as `slash` or `Escape`. */
    readonly keyName: string;
    /** The character the key types, or the empty string. */
    readonly character: string;
    readonly modifiers: HeldModifiers;
    /** What `Gtk.accelerator_valid()` says, with Tab allowed under a modifier. */
    readonly valid: boolean;
    /** What `Gtk.accelerator_name()` spells for the press. */
    readonly accelerator: string;
}

export type Capture =
    | { readonly kind: 'wait' }
    | { readonly kind: 'cancel' }
    | { readonly kind: 'clear' }
    | { readonly kind: 'refuse'; readonly reason: 'invalid' | 'needs-modifier' }
    | { readonly kind: 'set'; readonly accelerator: string };

// NOTE: forbidden_keyvals in panels/keyboard/keyboard-shortcuts.c (gnome-control-center tag
// 51.2.1), by GDK name: GDK calls the keyval of Mode_switch `Arabic_switch` too.
const NAVIGATION_KEYS: ReadonlySet<string> = new Set(
    'Home Left Up Right Down Page_Up Page_Down End Tab KP_Enter Return Mode_switch Arabic_switch'.split(
        ' ',
    ),
);

// NOTE: is_valid_binding in the same file refuses a letter, a digit or a key above with no
// modifier or Shift alone, and a bare space.
function needsModifier(press: KeyPress): boolean {
    if (press.modifiers === 'other') return false;
    if (press.keyName === 'space') return press.modifiers === 'none';
    return NAVIGATION_KEYS.has(press.keyName) || /^[\p{L}\p{N}]$/u.test(press.character);
}

// NOTE: on_key_pressed_cb in panels/keyboard/cc-keyboard-shortcut-editor.c
// (gnome-control-center tag 51.2.1): a modifier alone waits, a bare Escape cancels and a
// bare BackSpace removes the shortcut.
/** Decides what one key press in the shortcut dialog does. */
export function decideCapture(press: KeyPress): Capture {
    if (press.isModifier) return { kind: 'wait' };
    if (press.modifiers === 'none' && press.keyName === 'Escape') return { kind: 'cancel' };
    if (press.modifiers === 'none' && press.keyName === 'BackSpace') return { kind: 'clear' };
    if (!press.valid || normalizeAccelerator(press.accelerator) === null)
        return { kind: 'refuse', reason: 'invalid' };
    if (needsModifier(press)) return { kind: 'refuse', reason: 'needs-modifier' };
    return { kind: 'set', accelerator: press.accelerator };
}

/** The GDK modifier bits the capture reads, passed in so this module needs no Gdk import. */
export interface ModifierMasks {
    /** `Gdk.ModifierType.SHIFT_MASK`. */
    readonly shift: number;
    /** `Gdk.ModifierType.LOCK_MASK`, the Caps Lock bit. */
    readonly lock: number;
    /** What `Gtk.accelerator_get_default_mod_mask()` returns. */
    readonly defaults: number;
}

// NOTE: normalize_keyval_and_mask in panels/keyboard/keyboard-shortcuts.c (gnome-control-
// center tag 51.2.1): Shift counts as a modifier next to GTK's default ones, Caps Lock never.
function explicitMask(masks: ModifierMasks): number {
    return masks.defaults | masks.shift;
}

/** The modifier bits a press holds, as the shortcut saves them. */
export function heldModifierBits(state: number, masks: ModifierMasks): number {
    return state & explicitMask(masks) & ~masks.lock;
}

/** The modifier bits left for `Gdk.Display.translate_key`, so it gives the unmodified key. */
export function translationState(state: number, masks: ModifierMasks): number {
    return state & ~explicitMask(masks);
}

/** Sorts the held modifier bits into the three cases `decideCapture` tells apart. */
export function heldModifiers(bits: number, masks: ModifierMasks): HeldModifiers {
    if (bits === 0) return 'none';
    return bits === masks.shift ? 'shift' : 'other';
}

/** The keyval the keycode gives without modifiers, or the pressed one when GDK finds none. */
export function unmodifiedKeyval(found: boolean, unmodified: number, pressed: number): number {
    return found ? unmodified : pressed;
}

// NOTE: X keysyms XK_Tab and XK_ISO_Left_Tab, the values of GDK_KEY_Tab and GDK_KEY_ISO_Left_Tab
// in gdk/gdkkeysyms.h (GTK tag 4.24.2).
const KEY_TAB = 0xff09;
const KEY_ISO_LEFT_TAB = 0xfe20;

// NOTE: normalize_keyval_and_mask in keyboard-shortcuts.c (gnome-control-center 51.2.1) reads
// ISO_Left_Tab, the keyval Shift+Tab gives, as Tab.
/** Reads ISO_Left_Tab as Tab and leaves any other keyval as it is. */
export function unshiftTab(keyval: number): number {
    return keyval === KEY_ISO_LEFT_TAB ? KEY_TAB : keyval;
}

// NOTE: is_valid_accel in keyboard-shortcuts.c (gnome-control-center 51.2.1) allows Tab under
// a modifier, which gtk_accelerator_valid refuses.
/** Whether a press can be a shortcut, given what `Gtk.accelerator_valid()` says of it. */
export function acceptsAccelerator(gtkValid: boolean, keyval: number, bits: number): boolean {
    return gtkValid || (keyval === KEY_TAB && bits !== 0);
}

/** The character for what `Gdk.keyval_to_unicode()` returns, where 0 means none. */
export function keyCharacter(code: number): string {
    return code === 0 ? '' : String.fromCodePoint(code);
}

// No specification governs this: our own design. A dialog with a Save button leaves these keys
// to GTK, so the keyboard still reaches its buttons.
/** Whether a press moves the focus or presses a button in a dialog. */
export function movesInDialog(press: KeyPress): boolean {
    if (press.isModifier) return false;
    if (press.keyName === 'Tab') return press.modifiers !== 'other';
    return press.modifiers === 'none' && /^(Return|KP_Enter|space)$/.test(press.keyName);
}
