import Adw from 'gi://Adw';
import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { addressParts } from './address-parts.js';
import {
    changeLinks,
    checkLink,
    hasProblems,
    type LinkProblems,
    parseEntries,
    type QuickLink,
    toEntry,
} from './lib/quick-links.js';
import { QUICK_LINKS_KEY } from './lib/settings.js';

/** The window the group lives in: the parent of its dialog, which also shows its toast. */
interface Host extends Gtk.Widget {
    add_toast(toast: Adw.Toast): void;
}

interface Context {
    readonly window: Host;
    readonly settings: Gio.Settings;
}

function readSetting(settings: Gio.Settings): QuickLink[] {
    const value: unknown = settings.get_value(QUICK_LINKS_KEY).deepUnpack();
    return parseEntries(value);
}

function writeSetting(settings: Gio.Settings, links: readonly QuickLink[]): void {
    settings.set_value(QUICK_LINKS_KEY, new GLib.Variant('a(sss)', links.map(toEntry)));
}

function nameSentence(problem: LinkProblems['name']): string | null {
    switch (problem) {
        case 'empty':
            return _('Enter a name.');
        case null:
            return null;
    }
}

function keywordSentence(problem: LinkProblems['keyword']): string | null {
    switch (problem) {
        case 'word':
            return _('A keyword is one word, without spaces or “!”.');
        case 'taken':
            return _('Another quick link has this keyword.');
        case null:
            return null;
    }
}

function addressSentence(problem: LinkProblems['address']): string | null {
    switch (problem) {
        case 'placeholder-twice':
            return _('Use %s at most once in the address.');
        case 'not-web':
            return _('An address with %s must be an http or https address.');
        case 'invalid':
            return _('Enter a complete address. A web address starts with https.');
        case 'taken':
            return _('Another quick link has this address.');
        case null:
            return null;
    }
}

interface Field {
    readonly row: Adw.EntryRow;
    readonly key: keyof LinkProblems;
    // A field of a new link shows no error before you type in it.
    touched: boolean;
}

interface Form {
    readonly box: Gtk.Box;
    readonly fields: readonly Field[];
    readonly problem: Gtk.Label;
    read(): QuickLink;
}

function buildForm(link: QuickLink | null): Form {
    const entry = (title: string, text: string, purpose: Gtk.InputPurpose): Adw.EntryRow =>
        new Adw.EntryRow({ title, text, input_purpose: purpose, activates_default: true });
    const name = entry(_('Name'), link?.name ?? '', Gtk.InputPurpose.FREE_FORM);
    const keyword = entry(_('Keyword (optional)'), link?.keyword ?? '', Gtk.InputPurpose.FREE_FORM);
    const address = entry(_('Address'), link?.address ?? '', Gtk.InputPurpose.URL);
    const group = new Adw.PreferencesGroup({
        description: _('In the address, %s stands for the text you type after the keyword.'),
    });
    for (const row of [name, keyword, address]) group.add(row);
    const problem = new Gtk.Label({ wrap: true, xalign: 0, css_classes: ['error'] });
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        margin_top: 12,
        margin_bottom: 24,
        margin_start: 12,
        margin_end: 12,
    });
    box.append(group);
    box.append(problem);
    const touched = link !== null;
    return {
        box,
        problem,
        fields: [
            { row: name, key: 'name', touched },
            { row: keyword, key: 'keyword', touched },
            { row: address, key: 'address', touched },
        ],
        read: () => ({
            name: name.text.trim(),
            keyword: keyword.text.trim(),
            address: address.text.trim(),
        }),
    };
}

// Marks the invalid fields, says why, and returns true when the link can be saved.
function showProblems(form: Form, others: readonly QuickLink[]): boolean {
    const problems = checkLink(form.read(), others, addressParts);
    const sentences = {
        name: nameSentence(problems.name),
        keyword: keywordSentence(problems.keyword),
        address: addressSentence(problems.address),
    };
    const shown: string[] = [];
    for (const field of form.fields) {
        const sentence = field.touched ? sentences[field.key] : null;
        if (sentence === null) {
            field.row.remove_css_class('error');
        } else {
            field.row.add_css_class('error');
            shown.push(sentence);
        }
    }
    form.problem.label = shown.join('\n');
    form.problem.visible = shown.length > 0;
    return !hasProblems(problems);
}

function removeLink(context: Context, link: QuickLink): void {
    const { window, settings } = context;
    const before = readSetting(settings);
    const after = changeLinks(before, link, null);
    writeSetting(settings, after);
    // NOTE: the HIG offers undo for a destructive action in a toast
    // (https://developer.gnome.org/hig/patterns/feedback/toasts.html).
    const toast = new Adw.Toast({ title: _('Quick link removed'), button_label: _('Undo') });
    const index = before.findIndex((other) => other.address === link.address);
    toast.connect('button-clicked', () => {
        const links = readSetting(settings);
        links.splice(Math.max(0, index), 0, link);
        writeSetting(settings, links);
    });
    window.add_toast(toast);
}

function removeGroup(dialog: Adw.Dialog, remove: () => void): Adw.PreferencesGroup {
    const group = new Adw.PreferencesGroup();
    const row = new Adw.ButtonRow({ title: _('Remove Quick Link') });
    // Added, not set through css_classes, which would drop the row's own style classes.
    row.add_css_class('destructive-action');
    row.connect('activated', () => {
        dialog.close();
        remove();
    });
    group.add(row);
    return group;
}

// The dialog with Cancel and the button that saves in its header bar.
function buildDialog(title: string, confirm: string, content: Gtk.Widget) {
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

// Adds a link when `link` is null, and changes or removes `link` otherwise.
function editLink(context: Context, link: QuickLink | null): void {
    const { window, settings } = context;
    const form = buildForm(link);
    const { dialog, save } =
        link === null
            ? buildDialog(_('Add Quick Link'), _('Add'), form.box)
            : buildDialog(_('Edit Quick Link'), _('Save'), form.box);
    const others = changeLinks(readSetting(settings), link, null);
    const check = (): void => {
        save.sensitive = showProblems(form, others);
    };
    for (const field of form.fields) {
        field.row.connect('changed', () => {
            field.touched = true;
            check();
        });
    }
    save.connect('clicked', () => {
        writeSetting(settings, changeLinks(readSetting(settings), link, form.read()));
        dialog.close();
    });
    if (link !== null)
        form.box.append(
            removeGroup(dialog, () => {
                removeLink(context, link);
            }),
        );
    check();
    dialog.present(window);
}

function linkRow(context: Context, link: QuickLink): Adw.ActionRow {
    const row = new Adw.ActionRow({
        // A name or an address is plain text, and `&` in one is not markup.
        use_markup: false,
        title: link.name,
        subtitle: link.keyword === '' ? link.address : `!${link.keyword} · ${link.address}`,
        subtitle_lines: 1,
        activatable: true,
    });
    row.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic' }));
    row.connect('activated', () => {
        editLink(context, link);
    });
    return row;
}

/**
 * The quick links (docs/architecture.md section 9.2). The handler on `settings` is added to
 * `handlers`, which the window disconnects when it closes.
 */
export function quickLinksGroup(
    window: Host,
    settings: Gio.Settings,
    handlers: number[],
): Adw.PreferencesGroup {
    const context = { window, settings };
    const group = new Adw.PreferencesGroup({
        title: _('Quick links'),
        description: _('Find a link by its name, or type “!”, its keyword and what to search for.'),
    });
    const add = new Gtk.Button({
        child: new Adw.ButtonContent({ icon_name: 'list-add-symbolic', label: _('Add') }),
        css_classes: ['flat'],
        valign: Gtk.Align.CENTER,
    });
    add.connect('clicked', () => {
        editLink(context, null);
    });
    group.header_suffix = add;
    let rows: Adw.ActionRow[] = [];
    const show = (): void => {
        for (const row of rows) group.remove(row);
        rows = readSetting(settings).map((link) => linkRow(context, link));
        for (const row of rows) group.add(row);
    };
    show();
    handlers.push(settings.connect(`changed::${QUICK_LINKS_KEY}`, show));
    return group;
}
