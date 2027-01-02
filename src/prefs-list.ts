import Adw from 'gi://Adw';
import type Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { changeList, insertAt } from './lib/list-change.js';

// The parts that the preferences' lists share (docs/architecture.md section 9.2): a group of
// rows, a dialog to add, change or remove one, and Undo after a removal.

/** The window the group lives in: the parent of its dialogs, which also shows its toasts. */
export interface Host extends Gtk.Widget {
    add_toast(toast: Adw.Toast): void;
}

/** A list stored in a setting. */
export interface ListStore<T> {
    read(): T[];
    write(items: readonly T[]): void;
    same(a: T, b: T): boolean;
    /**
     * What Undo of the removal of `item` from `before` writes, for a list whose entries can
     * take each other's place. Without it, the item goes back where it was.
     */
    restore?(before: readonly T[], item: T): Restored<T>;
}

/** What Undo writes, or null to leave the list, and what a toast then says, or null. */
export interface Restored<T> {
    readonly items: readonly T[] | null;
    readonly notice: string | null;
}

/** Removes `item` and shows a toast that puts it back where it was. */
export function removeWithUndo<T>(window: Host, store: ListStore<T>, item: T, title: string): void {
    const before = store.read();
    const index = before.findIndex((other) => store.same(other, item));
    store.write(changeList(before, item, null, (a, b) => store.same(a, b)));
    // NOTE: the HIG offers undo for a destructive action in a toast
    // (https://developer.gnome.org/hig/patterns/feedback/toasts.html).
    const toast = new Adw.Toast({ title, button_label: _('Undo') });
    toast.connect('button-clicked', () => {
        const { items, notice } = store.restore?.(before, item) ?? {
            items: insertAt(store.read(), index, item),
            notice: null,
        };
        if (items !== null) store.write(items);
        // The notice can hold the user's text, and `&` in it is not markup.
        if (notice !== null) window.add_toast(new Adw.Toast({ title: notice, use_markup: false }));
    });
    window.add_toast(toast);
}

/** A group with the one button that removes what the dialog edits. */
export function removeGroup(
    dialog: Adw.Dialog,
    title: string,
    remove: () => void,
): Adw.PreferencesGroup {
    const group = new Adw.PreferencesGroup();
    const row = new Adw.ButtonRow({ title });
    // Added, not set through css_classes, which would drop the row's own style classes.
    row.add_css_class('destructive-action');
    row.connect('activated', () => {
        dialog.close();
        remove();
    });
    group.add(row);
    return group;
}

/** The dialog's content: `children` above each other. */
export function formBox(...children: readonly Gtk.Widget[]): Gtk.Box {
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        margin_top: 12,
        margin_bottom: 24,
        margin_start: 12,
        margin_end: 12,
    });
    for (const child of children) box.append(child);
    return box;
}

/** A field of a form and what is wrong with it, or null when nothing is shown. */
export interface FieldCheck {
    readonly widget: Gtk.Widget;
    readonly sentence: string | null;
}

// The widget that takes the focus: an entry row's accessible is not the text you type in.
function focusTarget(widget: Gtk.Widget): Gtk.Widget {
    const delegate = widget instanceof Gtk.Editable ? widget.get_delegate() : null;
    return delegate instanceof Gtk.Widget ? delegate : widget;
}

// NOTE: GTK's accessible invalid state and its error message relation
// (https://docs.gtk.org/gtk4/iface.Accessible.html, GTK 4.24).
/** Marks `widget` as holding what can't be saved, or not, with the label that says why. */
export function setInvalid(widget: Gtk.Widget, invalid: boolean, problem?: Gtk.Label): void {
    const target = focusTarget(widget);
    if (!invalid) {
        widget.remove_css_class('error');
        target.reset_state(Gtk.AccessibleState.INVALID);
        target.reset_relation(Gtk.AccessibleRelation.ERROR_MESSAGE);
        return;
    }
    widget.add_css_class('error');
    target.update_state([Gtk.AccessibleState.INVALID], [Gtk.AccessibleInvalidState.TRUE]);
    if (problem !== undefined)
        target.update_relation(
            [Gtk.AccessibleRelation.ERROR_MESSAGE],
            [Gtk.AccessibleList.new_from_list([problem])],
        );
}

/** Has a screen reader read `text`, which `widget` shows. */
export function announce(widget: Gtk.Widget, text: string): void {
    widget.announce(text, Gtk.AccessibleAnnouncementPriority.MEDIUM);
}

/** Shows `text` in `label`, or hides it for none, and reads a new one to a screen reader. */
export function showProblem(label: Gtk.Label, text: string): void {
    const isNew = text !== '' && (!label.visible || label.label !== text);
    label.label = text;
    label.visible = text !== '';
    if (isNew) announce(label, text);
}

/** The label that says why a form cannot be saved. */
export function problemLabel(): Gtk.Label {
    const css_classes = ['error'];
    return new Gtk.Label({ wrap: true, xalign: 0, css_classes, visible: false });
}

/** Marks the invalid fields and says why. */
export function showSentences(problem: Gtk.Label, checks: readonly FieldCheck[]): void {
    const shown: string[] = [];
    for (const { widget, sentence } of checks) {
        setInvalid(widget, sentence !== null, problem);
        if (sentence !== null) shown.push(sentence);
    }
    showProblem(problem, shown.join('\n'));
}

/** The dialog with Cancel and the button that saves in its header bar. */
export function buildDialog(title: string, confirm: string, content: Gtk.Widget) {
    const header = new Adw.HeaderBar({
        show_start_title_buttons: false,
        show_end_title_buttons: false,
    });
    const cancel = new Gtk.Button({ label: _('Cancel') });
    const save = new Gtk.Button({ label: confirm, css_classes: ['suggested-action'] });
    header.pack_start(cancel);
    header.pack_end(save);
    const view = new Adw.ToolbarView({ content });
    view.add_top_bar(header);
    const dialog = new Adw.Dialog({
        title,
        content_width: 480,
        child: view,
        default_widget: save,
    });
    cancel.connect('clicked', () => {
        dialog.close();
    });
    return { dialog, save };
}

/**
 * What a row of the list shows, and what opens when you activate it, or for a row with nothing
 * to change, what its remove button does.
 */
export type ListEntry = {
    readonly title: string;
    readonly subtitle: string;
} & ({ readonly activate: () => void } | { readonly remove: () => void });

interface ListRow {
    readonly row: Adw.ActionRow;
    show(entry: ListEntry): void;
}

/** Names a button that stands in each row of a list after that row's item. */
export function nameAfter(button: Gtk.Button, sentence: string, item: string): void {
    // A function, so a `$` in your text is not read as a replacement pattern.
    const name = sentence.replace('%s', () => item);
    button.update_property([Gtk.AccessibleProperty.LABEL], [name]);
}

function removeButton(remove: () => void): Gtk.Button {
    const button = new Gtk.Button({
        icon_name: 'user-trash-symbolic',
        tooltip_text: _('Remove'),
        css_classes: ['flat'],
        valign: Gtk.Align.CENTER,
    });
    button.connect('clicked', remove);
    return button;
}

// The rows of one list are all of the first one's kind.
function createRow(first: ListEntry): ListRow {
    let entry = first;
    const row = new Adw.ActionRow({
        // The user's text is plain, and `&` in it is not markup.
        use_markup: false,
        subtitle_lines: 1,
    });
    let button: Gtk.Button | null = null;
    if ('remove' in first) {
        button = removeButton(() => {
            if ('remove' in entry) entry.remove();
        });
        row.add_suffix(button);
    } else {
        row.activatable = true;
        row.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic' }));
        row.connect('activated', () => {
            if ('activate' in entry) entry.activate();
        });
    }
    const show = (next: ListEntry): void => {
        entry = next;
        row.title = next.title;
        row.subtitle = next.subtitle;
        if (button !== null) nameAfter(button, _('Remove %s'), next.title);
    };
    show(first);
    return { row, show };
}

/** What a list group shows: its texts, its entries and, for one you add to here, Add. */
export interface ListGroup {
    readonly title: string;
    readonly description: string;
    readonly settings: Gio.Settings;
    /** The keys whose change fills the rows anew. */
    readonly keys: readonly string[];
    /** The handlers on `settings` are added here; the window disconnects it when it closes. */
    readonly handlers: number[];
    readonly add?: () => void;
    /** The label of the Add button, when "Add" alone does not say what it adds. */
    readonly addLabel?: string;
    /** A row that stays above the list's. */
    readonly lead?: Gtk.Widget;
    readonly entries: () => readonly ListEntry[];
}

function addButton(label: string, add: () => void): Gtk.Button {
    const button = new Gtk.Button({
        child: new Adw.ButtonContent({ icon_name: 'list-add-symbolic', label }),
        css_classes: ['flat'],
        valign: Gtk.Align.CENTER,
    });
    button.connect('clicked', add);
    return button;
}

/** A group whose rows follow the setting, with an Add button when the list takes one. */
export function listGroup(list: ListGroup): Adw.PreferencesGroup {
    const group = new Adw.PreferencesGroup({ title: list.title, description: list.description });
    if (list.add !== undefined)
        group.header_suffix = addButton(list.addLabel ?? _('Add'), list.add);
    if (list.lead !== undefined) group.add(list.lead);
    const rows: ListRow[] = [];
    // Rows are kept and filled anew: without the row that has the focus, the page would scroll
    // back to its top.
    const show = (): void => {
        const entries = list.entries();
        for (const { row } of rows.splice(entries.length)) group.remove(row);
        for (const [index, entry] of entries.entries()) {
            const known = rows[index];
            if (known !== undefined) {
                known.show(entry);
                continue;
            }
            const added = createRow(entry);
            rows.push(added);
            group.add(added.row);
        }
    };
    show();
    for (const key of list.keys) list.handlers.push(list.settings.connect(`changed::${key}`, show));
    return group;
}
