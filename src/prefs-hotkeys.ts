import Adw from 'gi://Adw';
import type Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import type { Capture } from './lib/capture.js';
import { describeThrown } from './lib/contain.js';
import {
    changeHotkeys,
    freeSlot,
    holderOf,
    type Hotkey,
    hotkeyOf,
    ownSlot,
    restoreHotkey,
} from './lib/hotkeys.js';
import { insertAt } from './lib/list-change.js';
import { error, warn } from './lib/log.js';
import type { PrefsRequest } from './lib/prefs-request.js';
import { HOTKEY_SLOTS } from './lib/settings.js';
import { type BindingSets, findClashLabels } from './lib/shortcut-check.js';
import { captureKeys, refusal } from './prefs-capture.js';
import { emptyStale, ownKeys, readStoredHotkeys, writeHotkeys } from './prefs-hotkey-store.js';
import {
    buildDialog,
    formBox,
    type Host,
    type ListEntry,
    problemLabel,
    removeGroup,
    showProblem,
} from './prefs-list.js';

/** What the hotkey rows and dialog need of the preferences window. */
export interface HotkeyContext {
    readonly window: Host;
    readonly settings: Gio.Settings;
    /** The bindings the conflict check of section 9.2 compares with. */
    readonly sets: BindingSets;
    readonly cancellable: Gio.Cancellable;
}

/** The result the dialog sets the hotkey of, and the entry it has, or null. */
interface Target {
    readonly id: string;
    readonly name: string;
    readonly original: Hotkey | null;
}

/** The dialog's widgets that change with the captured keys. */
interface Form {
    readonly box: Gtk.Box;
    readonly keys: Adw.ShortcutLabel;
    readonly problem: Gtk.Label;
    readonly clash: Gtk.Label;
}

function buildForm(name: string): Form {
    // The user's text is plain, and `&` in it is not markup.
    const result = new Adw.ActionRow({ title: name, use_markup: false });
    const keys = new Adw.ShortcutLabel({ disabled_text: _('None'), valign: Gtk.Align.CENTER });
    const row = new Adw.ActionRow({ title: _('Hotkey') });
    row.add_suffix(keys);
    const group = new Adw.PreferencesGroup({
        description: _('Press the keys that open this result. Backspace clears them.'),
    });
    group.add(result);
    group.add(row);
    const problem = problemLabel();
    const clash = new Gtk.Label({
        wrap: true,
        xalign: 0,
        css_classes: ['warning'],
        visible: false,
    });
    return { box: formBox(group, problem, clash), keys, problem, clash };
}

// The slot a save writes: the entry's own, else a free one, else null with all ten in use.
function slotFor(context: HotkeyContext, { original }: Target): string | null {
    const entries = readStoredHotkeys(context.settings);
    const own = original === null ? null : ownSlot(entries, original);
    return own ?? freeSlot(entries);
}

// Why `accelerator` cannot be the hotkey of the slot, or the empty string.
function refusalFor(context: HotkeyContext, slot: string | null, accelerator: string): string {
    if (slot === null) return _('All ten hotkeys are in use. Remove one first.');
    const keys = ownKeys(context.settings);
    const holder = holderOf(accelerator, keys, readStoredHotkeys(context.settings), slot);
    switch (holder?.kind) {
        case 'toggle':
            return _('These keys open Kompas');
        case 'hotkey': {
            const name = holder.hotkey.name || holder.hotkey.id;
            return _('These keys are already the hotkey of %s').replace('%s', () => name);
        }
        case undefined:
            return '';
    }
}

// Writes the hotkey of `target` with `accelerator` into `slot` (docs/architecture.md section
// 10.10: the entry before its slot).
function save(context: HotkeyContext, target: Target, slot: string, accelerator: string): void {
    const { settings } = context;
    const { id, name, original } = target;
    const before = readStoredHotkeys(settings);
    const after = changeHotkeys(before, original, { slot, id, name });
    for (const dropped of before) {
        const old = ownSlot(before, dropped);
        if (dropped.id === id && old !== null && old !== slot) settings.set_strv(old, []);
    }
    emptyStale(settings, accelerator, before);
    writeHotkeys(settings, after);
    settings.set_strv(slot, [accelerator]);
}

class HotkeyDialog {
    readonly #context: HotkeyContext;
    readonly #target: Target;
    readonly #form: Form;
    readonly #dialog: Adw.Dialog;
    readonly #save: Gtk.Button;
    #accelerator = '';
    // A newer capture discards an older result of the conflict check.
    #check = 0;

    constructor(context: HotkeyContext, target: Target) {
        this.#context = context;
        this.#target = target;
        this.#form = buildForm(target.name || target.id);
        const { dialog, save: button } =
            target.original === null
                ? buildDialog(_('Set Hotkey'), _('Set'), this.#form.box)
                : buildDialog(_('Edit Hotkey'), _('Save'), this.#form.box);
        this.#dialog = dialog;
        this.#save = button;
    }

    present(): void {
        const { original } = this.#target;
        const { window, settings } = this.#context;
        const slot = original === null ? null : ownSlot(readStoredHotkeys(settings), original);
        this.#show(slot === null ? '' : (settings.get_strv(slot)[0] ?? ''));
        captureKeys(this.#dialog, true, (capture) => {
            this.#captured(capture);
        });
        this.#save.connect('clicked', () => {
            this.#commit();
        });
        if (original !== null)
            this.#form.box.append(
                removeGroup(this.#dialog, _('Remove Hotkey'), () => {
                    removeHotkey(this.#context, original);
                }),
            );
        this.#dialog.present(window);
    }

    #captured(capture: Capture): void {
        switch (capture.kind) {
            case 'wait':
                break;
            case 'cancel':
                this.#dialog.close();
                break;
            case 'clear':
                this.#show('');
                break;
            case 'refuse':
                // Each refused press is read out, the same reason twice too.
                this.#form.problem.visible = false;
                showProblem(this.#form.problem, refusal(capture));
                break;
            case 'set':
                this.#show(capture.accelerator);
                // Return then saves, instead of pressing the button that had the focus.
                if (this.#save.sensitive) this.#save.grab_focus();
                break;
        }
    }

    // Shows the captured keys, what refuses them, and who else uses them.
    #show(accelerator: string): void {
        this.#accelerator = accelerator;
        this.#form.keys.accelerator = accelerator;
        const slot = slotFor(this.#context, this.#target);
        const why =
            slot !== null && accelerator === '' ? '' : refusalFor(this.#context, slot, accelerator);
        showProblem(this.#form.problem, why);
        this.#save.sensitive = accelerator !== '' && why === '';
        this.#showClash(accelerator);
    }

    #showClash(accelerator: string): void {
        const { clash } = this.#form;
        clash.visible = false;
        const current = ++this.#check;
        if (accelerator === '') return;
        const { sets, cancellable } = this.#context;
        findClashLabels([accelerator], sets, (line) => {
            if (!cancellable.is_cancelled()) warn(line);
        })
            .then((labels) => {
                if (current !== this.#check || labels.length === 0) return;
                showProblem(clash, `${_('Also used by:')} ${labels.join(', ')}`);
            })
            .catch((thrown: unknown) => {
                error(`shortcut check failed: ${describeThrown(thrown)}`);
            });
    }

    // The settings may have changed since the capture, so the rules are checked again.
    #commit(): void {
        const slot = slotFor(this.#context, this.#target);
        const accelerator = this.#accelerator;
        if (
            slot === null ||
            accelerator === '' ||
            refusalFor(this.#context, slot, accelerator) !== ''
        ) {
            this.#show(accelerator);
            return;
        }
        save(this.#context, this.#target, slot, accelerator);
        this.#dialog.close();
    }
}

function undoRemoval(
    context: HotkeyContext,
    removed: Hotkey,
    at: number,
    keys: readonly string[],
): void {
    const { window, settings } = context;
    const entries = readStoredHotkeys(settings);
    const plan = restoreHotkey(entries, removed, keys, ownKeys(settings));
    const tell = (title: string): void => {
        window.add_toast(new Adw.Toast({ title }));
    };
    switch (plan.kind) {
        case 'replaced':
            tell(_('This result has a new hotkey, which stays'));
            break;
        case 'full':
            tell(_('All ten hotkeys are in use'));
            break;
        case 'restore':
            writeHotkeys(settings, insertAt(entries, at, plan.hotkey));
            for (const key of plan.keys) emptyStale(settings, key, readStoredHotkeys(settings));
            settings.set_strv(plan.hotkey.slot, [...plan.keys]);
            if (plan.keys.length < keys.length)
                tell(_('The keys are in use now, so the hotkey has none'));
            break;
    }
}

// Removes a hotkey, the slot first, and offers Undo.
function removeHotkey(context: HotkeyContext, hotkey: Hotkey): void {
    const { window, settings } = context;
    const entries = readStoredHotkeys(settings);
    const at = entries.findIndex((entry) => entry.slot === hotkey.slot && entry.id === hotkey.id);
    const slot = ownSlot(entries, hotkey);
    const keys = slot === null ? [] : settings.get_strv(slot);
    if (slot !== null) settings.set_strv(slot, []);
    writeHotkeys(settings, changeHotkeys(entries, hotkey, null));
    // NOTE: the HIG offers undo for a destructive action in a toast
    // (https://developer.gnome.org/hig/patterns/feedback/toasts.html).
    const toast = new Adw.Toast({ title: _('Hotkey removed'), button_label: _('Undo') });
    toast.connect('button-clicked', () => {
        // A skipped entry holds no slot, so it comes back as it was.
        if (slot === null)
            writeHotkeys(settings, insertAt(readStoredHotkeys(settings), at, hotkey));
        else undoRemoval(context, hotkey, at, keys);
    });
    window.add_toast(toast);
}

/** Opens the hotkey dialog for the result of a request (docs/architecture.md section 10.10). */
export function hotkeyDialog(context: HotkeyContext): (request: PrefsRequest) => void {
    return ({ id, name }) => {
        const original = hotkeyOf(readStoredHotkeys(context.settings), id);
        new HotkeyDialog(context, { id, name, original }).present();
    };
}

// How GTK spells the keys of a slot, such as "Super+J".
function keysLabel(settings: Gio.Settings, slot: string): string {
    const accelerator = HOTKEY_SLOTS.includes(slot) ? (settings.get_strv(slot)[0] ?? '') : '';
    const [parsed, keyval, modifiers] = Gtk.accelerator_parse(accelerator);
    return parsed && modifiers !== null ? Gtk.accelerator_get_label(keyval, modifiers) : _('None');
}

/** The rows of the hotkeys, in the order of the setting. */
export function hotkeyEntries(context: HotkeyContext): ListEntry[] {
    const { settings } = context;
    return readStoredHotkeys(settings).map((hotkey) => ({
        // The stored name, so the hotkey of an app that is gone still says what it was.
        title: hotkey.name || hotkey.id,
        subtitle: _('Hotkey: %s').replace('%s', () => keysLabel(settings, hotkey.slot)),
        activate: () => {
            new HotkeyDialog(context, {
                id: hotkey.id,
                name: hotkey.name,
                original: hotkey,
            }).present();
        },
    }));
}
