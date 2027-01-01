import Adw from 'gi://Adw';
import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
    type Alias,
    aliasOf,
    type AliasProblems,
    type AliasUndo,
    changeAliases,
    checkAlias,
    parseAliasEntries,
    readAliases,
    restoreAlias,
    toAliasEntry,
} from './lib/aliases.js';
import type { PrefsRequest } from './lib/prefs-request.js';
import { ALIASES_KEY } from './lib/settings.js';
import {
    buildDialog,
    formBox,
    type Host,
    type ListEntry,
    type ListStore,
    problemLabel,
    removeGroup,
    removeWithUndo,
    type Restored,
    showSentences,
} from './prefs-list.js';

interface Context {
    readonly window: Host;
    readonly store: ListStore<Alias>;
}

function restored(undo: AliasUndo): Restored<Alias> {
    switch (undo.kind) {
        case 'restore':
            return { items: undo.aliases, notice: null };
        case 'replaced':
            return { items: null, notice: _('This result has a new alias, which stays') };
        case 'taken': {
            const name = undo.holder.name || undo.holder.id;
            const notice = _('This is already the alias of %s.').replace('%s', () => name);
            return { items: null, notice };
        }
    }
}

function aliasStore(settings: Gio.Settings): ListStore<Alias> {
    const read = (): Alias[] => {
        const value: unknown = settings.get_value(ALIASES_KEY).deepUnpack();
        return parseAliasEntries(value);
    };
    return {
        read,
        restore: (before, removed) => restored(restoreAlias(read(), before, removed)),
        write: (aliases) => {
            const variant = new GLib.Variant('a(sss)', aliases.map(toAliasEntry));
            settings.set_value(ALIASES_KEY, variant);
        },
        same: (a, b) => a.alias === b.alias && a.id === b.id && a.name === b.name,
    };
}

// The alias of another result that the typed one is equal to, for the sentence that names it.
function holder(typed: Alias, others: readonly Alias[]): string {
    const found = others.find((other) => checkAlias(typed, [other]).alias === 'taken');
    return found === undefined ? '' : found.name || found.id;
}

function aliasSentence(problem: AliasProblems['alias'], takenBy: string): string | null {
    switch (problem) {
        case 'empty':
            return _('Enter an alias.');
        case 'too-long':
            return _('An alias has at most 32 characters.');
        case 'spaces':
            return _('An alias has no space at the start or the end.');
        case 'letter':
            return _('An alias starts with a letter.');
        case 'taken':
            return _('This is already the alias of %s.').replace('%s', () => takenBy);
        case null:
            return null;
    }
}

interface Form {
    readonly box: Gtk.Box;
    readonly alias: Adw.EntryRow;
    readonly problem: Gtk.Label;
}

function buildForm(name: string, alias: string): Form {
    // The user's text is plain, and `&` in it is not markup.
    const result = new Adw.ActionRow({ title: name, use_markup: false });
    const entry = new Adw.EntryRow({ title: _('Alias'), text: alias, activates_default: true });
    const group = new Adw.PreferencesGroup({
        description: _('Type the alias in Kompas to list this result first.'),
    });
    group.add(result);
    group.add(entry);
    const problem = problemLabel();
    return { box: formBox(group, problem), alias: entry, problem };
}

// What Save would write, and whether it holds the rules beside the other results' aliases.
function showProblems(
    context: Context,
    form: Form,
    target: Alias,
    typed: boolean,
): { readonly next: Alias; readonly valid: boolean } {
    const next = { ...target, alias: form.alias.text };
    const { aliases } = readAliases(context.store.read().filter((other) => other.id !== next.id));
    const problem = checkAlias(next, aliases).alias;
    const sentence = typed ? aliasSentence(problem, holder(next, aliases)) : null;
    showSentences(form.problem, [{ widget: form.alias, sentence }]);
    return { next, valid: problem === null };
}

// Sets the alias of the result of `target`; `original` is the entry it has, or null.
function editAlias(context: Context, target: Alias, original: Alias | null): void {
    const { window, store } = context;
    const form = buildForm(target.name || target.id, original?.alias ?? '');
    const { dialog, save } =
        original === null
            ? buildDialog(_('Set Alias'), _('Set'), form.box)
            : buildDialog(_('Edit Alias'), _('Save'), form.box);
    // A new alias shows no error before you type.
    let typed = original !== null;
    const check = () => showProblems(context, form, target, typed);
    form.alias.connect('changed', () => {
        typed = true;
        save.sensitive = check().valid;
    });
    save.sensitive = check().valid;
    save.connect('clicked', () => {
        const { next, valid } = check();
        if (!valid) return;
        store.write(changeAliases(store.read(), original, next));
        dialog.close();
    });
    if (original !== null)
        form.box.append(
            removeGroup(dialog, _('Remove Alias'), () => {
                removeWithUndo(window, store, original, _('Alias removed'));
            }),
        );
    dialog.focus_widget = form.alias;
    dialog.present(window);
}

/** Opens the alias dialog for the result of a request (docs/architecture.md section 10.10). */
export function aliasDialog(window: Host, settings: Gio.Settings): (request: PrefsRequest) => void {
    const context = { window, store: aliasStore(settings) };
    return ({ id, name }) => {
        const original = aliasOf(context.store.read(), id);
        editAlias(context, { alias: original?.alias ?? '', id, name }, original);
    };
}

function aliasEntry(context: Context, entry: Alias): ListEntry {
    return {
        // The stored name, so the alias of an app that is gone still says what it was.
        title: entry.name || entry.id,
        subtitle: _('Alias: %s').replace('%s', () => entry.alias),
        activate: () => {
            editAlias(context, entry, entry);
        },
    };
}

/** The rows of the aliases, in the order of the setting. */
export function aliasEntries(window: Host, settings: Gio.Settings): ListEntry[] {
    const context = { window, store: aliasStore(settings) };
    return context.store.read().map((entry) => aliasEntry(context, entry));
}
