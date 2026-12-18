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

// NOTE: is_valid_binding in panels/keyboard/keyboard-shortcuts.c (gnome-control-center tag
// 51.2.1) refuses a letter or digit with no modifier or Shift alone, and a bare space.
function typesText(press: KeyPress): boolean {
    if (press.modifiers === 'other') return false;
    if (press.keyName === 'space') return press.modifiers === 'none';
    return /^[\p{L}\p{N}]$/u.test(press.character);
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
    if (typesText(press)) return { kind: 'refuse', reason: 'needs-modifier' };
    return { kind: 'set', accelerator: press.accelerator };
}
