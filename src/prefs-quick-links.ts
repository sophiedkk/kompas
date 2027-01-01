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
    type LinkUndo,
    parseEntries,
    type QuickLink,
    restoreLink,
    toEntry,
} from './lib/quick-links.js';
import { QUICK_LINKS_KEY } from './lib/settings.js';
import {
    buildDialog,
    formBox,
    type Host,
    type ListEntry,
    listGroup,
    type ListStore,
    problemLabel,
    removeGroup,
    removeWithUndo,
    type Restored,
    showSentences,
} from './prefs-list.js';

interface Context {
    readonly window: Host;
    readonly settings: Gio.Settings;
    readonly store: ListStore<QuickLink>;
}

function restored(undo: LinkUndo): Restored<QuickLink> {
    switch (undo.kind) {
        case 'restore': {
            const notice = undo.keywordDropped
                ? _('The keyword is in use now, so the quick link has none')
                : null;
            return { items: undo.links, notice };
        }
        case 'address-taken':
            return { items: null, notice: _('Another quick link has this address.') };
    }
}

function linkStore(settings: Gio.Settings): ListStore<QuickLink> {
    const read = (): QuickLink[] => {
        const value: unknown = settings.get_value(QUICK_LINKS_KEY).deepUnpack();
        return parseEntries(value);
    };
    return {
        read,
        restore: (before, removed) => restored(restoreLink(read(), before, removed, addressParts)),
        write: (links) => {
            const variant = new GLib.Variant('a(sss)', links.map(toEntry));
            settings.set_value(QUICK_LINKS_KEY, variant);
        },
        same: (a, b) => a.name === b.name && a.keyword === b.keyword && a.address === b.address,
    };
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
    const problem = problemLabel();
    const box = formBox(group, problem);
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
    showSentences(
        form.problem,
        form.fields.map((field) => ({
            widget: field.row,
            sentence: field.touched ? sentences[field.key] : null,
        })),
    );
    return !hasProblems(problems);
}

// Adds a link when `link` is null, and changes or removes `link` otherwise.
function editLink(context: Context, link: QuickLink | null): void {
    const { window, store } = context;
    const form = buildForm(link);
    const { dialog, save } =
        link === null
            ? buildDialog(_('Add Quick Link'), _('Add'), form.box)
            : buildDialog(_('Edit Quick Link'), _('Save'), form.box);
    const others = changeLinks(store.read(), link, null);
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
        store.write(changeLinks(store.read(), link, form.read()));
        dialog.close();
    });
    if (link !== null)
        form.box.append(
            removeGroup(dialog, _('Remove Quick Link'), () => {
                removeWithUndo(window, store, link, _('Quick link removed'));
            }),
        );
    check();
    dialog.focus_widget = form.fields[0]?.row ?? null;
    dialog.present(window);
}

function linkEntry(context: Context, link: QuickLink): ListEntry {
    return {
        title: link.name,
        subtitle: link.keyword === '' ? link.address : `!${link.keyword} · ${link.address}`,
        activate: () => {
            editLink(context, link);
        },
    };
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
    const context = { window, settings, store: linkStore(settings) };
    return listGroup({
        title: _('Quick links'),
        description: _('Find a link by its name, or type “!”, its keyword and what to search for.'),
        settings,
        keys: [QUICK_LINKS_KEY],
        handlers,
        add: () => {
            editLink(context, null);
        },
        entries: () => context.store.read().map((link) => linkEntry(context, link)),
    });
}
