import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import type Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
    acceptsAccelerator,
    type Capture,
    decideCapture,
    heldModifierBits,
    heldModifiers,
    type KeyPress,
    keyCharacter,
    type ModifierMasks,
    movesInDialog,
    translationState,
    unmodifiedKeyval,
    unshiftTab,
} from './lib/capture.js';
import { holderOf } from './lib/hotkeys.js';
import { TOGGLE_KEY } from './lib/settings.js';
import { emptyStale, ownKeys, readStoredHotkeys } from './prefs-hotkey-store.js';
import { announce } from './prefs-list.js';

/** Why a press was refused, or the empty string for one that was not. */
export function refusal(capture: Capture): string {
    switch (capture.kind) {
        case 'refuse':
            return capture.reason === 'invalid'
                ? _('This key cannot be a shortcut')
                : _('Add Super, Ctrl or Alt to this key');
        case 'wait':
        case 'cancel':
        case 'clear':
        case 'set':
            return '';
    }
}

function asModifiers(bits: number): Gdk.ModifierType {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- Gdk.ModifierType is a flags type, so any OR of its bits is a value
    return bits;
}

function modifierMasks(): ModifierMasks {
    return {
        shift: Gdk.ModifierType.SHIFT_MASK,
        lock: Gdk.ModifierType.LOCK_MASK,
        defaults: Gtk.accelerator_get_default_mod_mask(),
    };
}

function translateKey(
    controller: Gtk.EventControllerKey,
    keyval: number,
    keycode: number,
    state: number,
): number {
    const display = controller.get_widget()?.get_display() ?? Gdk.Display.get_default();
    const [found, unmodified] = display?.translate_key(
        keycode,
        asModifiers(state),
        controller.get_group(),
    ) ?? [false, keyval];
    return unmodifiedKeyval(found, unmodified, keyval);
}

// NOTE: normalize_keyval_and_mask in panels/keyboard/keyboard-shortcuts.c (gnome-control-
// center tag 51.2.1) gives the order: the modifiers, then the unmodified key, lowercased.
function readPress(
    controller: Gtk.EventControllerKey,
    keyval: number,
    keycode: number,
    state: Gdk.ModifierType,
): KeyPress {
    const masks = modifierMasks();
    const bits = heldModifierBits(state, masks);
    const mask = asModifiers(bits);
    const translated = translateKey(controller, keyval, keycode, translationState(state, masks));
    const key = unshiftTab(Gdk.keyval_to_lower(translated));
    const event = controller.get_current_event();
    return {
        isModifier: event instanceof Gdk.KeyEvent && event.is_modifier(),
        keyName: Gdk.keyval_name(key) ?? '',
        character: keyCharacter(Gdk.keyval_to_unicode(key)),
        modifiers: heldModifiers(bits, masks),
        valid: acceptsAccelerator(Gtk.accelerator_valid(key, mask), key, bits),
        accelerator: Gtk.accelerator_name(key, mask),
    };
}

function isToplevel(surface: Gdk.Surface | null): surface is Gdk.Surface & Gdk.Toplevel {
    return surface !== null && 'inhibit_system_shortcuts' in surface;
}

// NOTE: inhibit_system_shortcuts in cc-keyboard-shortcut-editor.c (gnome-control-center tag
// 51.2.1): while it listens, the window takes the keys that GNOME Shell would act on, so a
// keystroke GNOME already uses reaches the dialog and its clash can show.
function inhibitWhileMapped(dialog: Adw.Dialog): void {
    let inhibited: Gdk.Toplevel | null = null;
    dialog.connect('map', () => {
        const surface = dialog.get_native()?.get_surface() ?? null;
        if (!isToplevel(surface)) return;
        surface.inhibit_system_shortcuts(null);
        inhibited = surface;
    });
    dialog.connect('closed', () => {
        inhibited?.restore_system_shortcuts();
        inhibited = null;
    });
}

/**
 * Reads the key presses of `dialog` as section 9.2 does and hands each decision to `handle`.
 * With `keepsButtons`, the keys that move in the dialog are left to it.
 */
export function captureKeys(
    dialog: Adw.Dialog,
    keepsButtons: boolean,
    handle: (capture: Capture) => void,
): void {
    const keys = new Gtk.EventControllerKey({ propagation_phase: Gtk.PropagationPhase.CAPTURE });
    keys.connect('key-pressed', (controller, keyval, keycode, state) => {
        const press = readPress(controller, keyval, keycode, state);
        if (keepsButtons && movesInDialog(press)) return Gdk.EVENT_PROPAGATE;
        handle(decideCapture(press));
        return Gdk.EVENT_STOP;
    });
    dialog.add_controller(keys);
    inhibitWhileMapped(dialog);
}

interface CaptureDialog {
    readonly dialog: Adw.Dialog;
    readonly problem: Gtk.Label;
}

function buildCaptureDialog(): CaptureDialog {
    const message = new Gtk.Label({
        label: _('Press the new shortcut. Escape cancels; Backspace removes the shortcut.'),
        wrap: true,
        justify: Gtk.Justification.CENTER,
    });
    const problem = new Gtk.Label({ wrap: true, css_classes: ['error'] });
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        margin_top: 24,
        margin_bottom: 24,
        margin_start: 24,
        margin_end: 24,
    });
    box.append(message);
    box.append(problem);
    const header = new Adw.ToolbarView({ content: box });
    header.add_top_bar(new Adw.HeaderBar());
    const dialog = new Adw.Dialog({
        title: _('Set Shortcut'),
        content_width: 360,
        child: header,
    });
    return { dialog, problem };
}

// Saves the shortcut, unless a hotkey holds it (docs/architecture.md section 10.10).
function saveToggle(settings: Gio.Settings, accelerator: string): string {
    const entries = readStoredHotkeys(settings);
    const holder = holderOf(accelerator, ownKeys(settings), entries, TOGGLE_KEY);
    if (holder?.kind === 'hotkey') {
        const name = holder.hotkey.name || holder.hotkey.id;
        return _('These keys are already the hotkey of %s').replace('%s', () => name);
    }
    emptyStale(settings, accelerator, entries);
    settings.set_strv(TOGGLE_KEY, [accelerator]);
    return '';
}

// Each refused press is read out, the same reason twice too.
function refuse(problem: Gtk.Label, why: string): void {
    problem.label = why;
    announce(problem, why);
}

/** The dialog that sets the shortcut that opens Kompas. */
export function captureShortcut(parent: Gtk.Widget, settings: Gio.Settings): void {
    const { dialog, problem } = buildCaptureDialog();
    captureKeys(dialog, false, (capture) => {
        switch (capture.kind) {
            case 'wait':
                break;
            case 'cancel':
                dialog.close();
                break;
            case 'clear':
                settings.set_strv(TOGGLE_KEY, []);
                dialog.close();
                break;
            case 'refuse':
                refuse(problem, refusal(capture));
                break;
            case 'set': {
                const why = saveToggle(settings, capture.accelerator);
                if (why === '') dialog.close();
                else refuse(problem, why);
                break;
            }
        }
    });
    dialog.present(parent);
}
