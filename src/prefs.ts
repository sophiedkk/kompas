import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {
    gettext as _,
    ExtensionPreferences,
} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
    acceptsAccelerator,
    type Capture,
    decideCapture,
    heldModifierBits,
    heldModifiers,
    type KeyPress,
    keyCharacter,
    type ModifierMasks,
    translationState,
    unmodifiedKeyval,
    unshiftTab,
} from './lib/capture.js';
import { EMPTY_STATE_KEY, type EmptyState, parseEmptyState } from './lib/empty-state.js';
import { logLine } from './lib/log.js';
import { LIST_ROWS_KEY, MAX_RESULTS_KEY, POPUP_WIDTH_KEY, TOGGLE_KEY } from './lib/settings.js';
import { findClashLabels } from './lib/shortcut-check.js';
import { prefsBindingSets } from './prefs-bindings.js';

const EMPTY_STATES: readonly EmptyState[] = ['recent', 'nothing', 'favourites'];

function emptyStateLabel(state: EmptyState): string {
    switch (state) {
        case 'recent':
            return _('Recent results');
        case 'nothing':
            return _('Nothing');
        case 'favourites':
            return _('Favourite apps');
    }
}

function refusal(capture: Capture): string {
    switch (capture.kind) {
        case 'refuse':
            return capture.reason === 'invalid'
                ? _('This key cannot be a shortcut.')
                : _('Add Super, Ctrl or Alt to this key.');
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
        title: _('Set shortcut'),
        content_width: 360,
        child: header,
    });
    return { dialog, problem };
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

function captureShortcut(parent: Gtk.Widget, settings: Gio.Settings): void {
    const { dialog, problem } = buildCaptureDialog();
    const keys = new Gtk.EventControllerKey({ propagation_phase: Gtk.PropagationPhase.CAPTURE });
    keys.connect('key-pressed', (controller, keyval, keycode, state) => {
        const capture = decideCapture(readPress(controller, keyval, keycode, state));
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
                problem.label = refusal(capture);
                break;
            case 'set':
                settings.set_strv(TOGGLE_KEY, [capture.accelerator]);
                dialog.close();
                break;
        }
        return Gdk.EVENT_STOP;
    });
    dialog.add_controller(keys);
    inhibitWhileMapped(dialog);
    dialog.present(parent);
}

/** The preferences window (docs/architecture.md section 9.2). */
export default class KompasPreferences extends ExtensionPreferences {
    // NOTE: ExtensionPrefsDialog in js/extensionPrefsDialog.js (org.gnome.Shell.Extensions,
    // tag 51.2) is an Adw.PreferencesWindow, deprecated in libadwaita 1.6 but what the host passes.
    // eslint-disable-next-line @typescript-eslint/no-deprecated, max-lines-per-function -- the host creates this type; a flat list of widgets, read top to bottom
    override fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
        const settings = this.getSettings();
        // NOTE: docs/architecture.md section 4.3: the preferences process has no signal
        // tracker, so each handler is connected with connect() and dropped on close-request.
        const handlers: number[] = [];
        const cancellable = new Gio.Cancellable();
        const sets = prefsBindingSets(this.uuid, cancellable);

        const page = new Adw.PreferencesPage({
            title: _('General'),
            icon_name: 'preferences-system-symbolic',
        });

        const shortcutGroup = new Adw.PreferencesGroup({ title: _('Shortcut') });
        const shortcutLabel = new Adw.ShortcutLabel({
            disabled_text: _('Disabled'),
            valign: Gtk.Align.CENTER,
        });
        const shortcutRow = new Adw.ActionRow({
            name: 'kompas-shortcut-row',
            title: _('Open Kompas'),
            activatable: true,
        });
        shortcutRow.add_suffix(shortcutLabel);
        shortcutRow.connect('activated', () => {
            captureShortcut(window, settings);
        });
        shortcutGroup.add(shortcutRow);
        page.add(shortcutGroup);

        let check = 0;
        const showShortcut = (): void => {
            const own = settings.get_strv(TOGGLE_KEY);
            shortcutLabel.accelerator = own[0] ?? '';
            shortcutRow.subtitle = '';
            const current = ++check;
            findClashLabels(own, sets, (line) => {
                if (!cancellable.is_cancelled()) console.warn(logLine(line));
            })
                .then((labels) => {
                    if (current !== check || labels.length === 0) return;
                    shortcutRow.subtitle = `${_('Also used by:')} ${labels.join(', ')}`;
                })
                .catch((error: unknown) => {
                    console.error(logLine(`shortcut check failed: ${String(error)}`));
                });
        };
        handlers.push(settings.connect(`changed::${TOGGLE_KEY}`, showShortcut));
        showShortcut();

        const resultsGroup = new Adw.PreferencesGroup({ title: _('Results') });
        const emptyRow = new Adw.ComboRow({
            title: _('Before you type'),
            subtitle: _('What Kompas lists while the search is empty'),
            model: Gtk.StringList.new(EMPTY_STATES.map(emptyStateLabel)),
        });
        const showEmptyState = (): void => {
            emptyRow.selected = EMPTY_STATES.indexOf(
                parseEmptyState(settings.get_string(EMPTY_STATE_KEY)),
            );
        };
        showEmptyState();
        emptyRow.connect('notify::selected', () => {
            const state = EMPTY_STATES[emptyRow.selected];
            if (state !== undefined && state !== settings.get_string(EMPTY_STATE_KEY))
                settings.set_string(EMPTY_STATE_KEY, state);
        });
        handlers.push(settings.connect(`changed::${EMPTY_STATE_KEY}`, showEmptyState));
        resultsGroup.add(emptyRow);

        // NOTE: the ranges match the schema's <range> elements (docs/architecture.md 9.1).
        const maxRow = Adw.SpinRow.new_with_range(1, 20, 1);
        maxRow.title = _('Maximum results');
        maxRow.subtitle = _('Apps and windows listed for a search');
        settings.bind(MAX_RESULTS_KEY, maxRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        resultsGroup.add(maxRow);

        const widthRow = Adw.SpinRow.new_with_range(30, 80, 5);
        widthRow.title = _('Popup width');
        widthRow.subtitle = _('In units of the text size');
        settings.bind(POPUP_WIDTH_KEY, widthRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        resultsGroup.add(widthRow);

        const rowsRow = Adw.SpinRow.new_with_range(4, 20, 1);
        rowsRow.title = _('List height');
        rowsRow.subtitle = _('Results shown before the list scrolls');
        settings.bind(LIST_ROWS_KEY, rowsRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        resultsGroup.add(rowsRow);
        page.add(resultsGroup);

        // eslint-disable-next-line @typescript-eslint/no-deprecated -- the host's window type
        window.add(page);

        window.connect('close-request', () => {
            cancellable.cancel();
            for (const id of handlers) settings.disconnect(id);
            Gio.Settings.unbind(maxRow, 'value');
            Gio.Settings.unbind(widthRow, 'value');
            Gio.Settings.unbind(rowsRow, 'value');
            return false;
        });
        return Promise.resolve();
    }
}
