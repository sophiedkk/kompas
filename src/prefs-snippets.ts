import Adw from 'gi://Adw';
import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { SNIPPETS_KEY } from './lib/settings.js';
import {
    changeSnippets,
    checkSnippet,
    firstLine,
    parseSnippetEntries,
    savedId,
    type Snippet,
    type SnippetProblems,
    toSnippetEntry,
} from './lib/snippets.js';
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
    showSentences,
} from './prefs-list.js';

interface Context {
    readonly window: Host;
    readonly store: ListStore<Snippet>;
}

function snippetStore(settings: Gio.Settings): ListStore<Snippet> {
    return {
        read: () => {
            const value: unknown = settings.get_value(SNIPPETS_KEY).deepUnpack();
            return parseSnippetEntries(value);
        },
        write: (snippets) => {
            const variant = new GLib.Variant('a(sss)', snippets.map(toSnippetEntry));
            settings.set_value(SNIPPETS_KEY, variant);
        },
        same: (a, b) => a.id === b.id && a.name === b.name && a.text === b.text,
    };
}

function nameSentence(problem: SnippetProblems['name']): string | null {
    switch (problem) {
        case 'empty':
            return _('Enter a name.');
        case 'lines':
            return _('A name is one line.');
        case null:
            return null;
    }
}

function textSentence(problem: SnippetProblems['text']): string | null {
    switch (problem) {
        case 'empty':
            return _('Enter a text.');
        case 'too-long':
            return _('The text is too long. A snippet holds at most 64 KiB.');
        case null:
            return null;
    }
}

interface TextField {
    readonly card: Gtk.ScrolledWindow;
    readonly buffer: Gtk.TextBuffer;
}

// NOTE: libadwaita's `.card` style class gives the multi-line field the look of a list's rows
// (https://gnome.pages.gitlab.gnome.org/libadwaita/doc/main/style-classes.html#cards).
function textField(text: string): TextField {
    const view = new Gtk.TextView({
        wrap_mode: Gtk.WrapMode.WORD_CHAR,
        top_margin: 12,
        bottom_margin: 12,
        left_margin: 12,
        right_margin: 12,
        css_classes: ['inline'],
    });
    view.update_property([Gtk.AccessibleProperty.LABEL], [_('Text')]);
    view.buffer.text = text;
    const card = new Gtk.ScrolledWindow({
        child: view,
        hscrollbar_policy: Gtk.PolicyType.NEVER,
        min_content_height: 160,
        max_content_height: 280,
        propagate_natural_height: true,
        css_classes: ['card'],
        overflow: Gtk.Overflow.HIDDEN,
    });
    return { card, buffer: view.buffer };
}

interface Form {
    readonly box: Gtk.Box;
    readonly name: Adw.EntryRow;
    readonly text: TextField;
    readonly problem: Gtk.Label;
    // A field of a new snippet shows no error before you type in it.
    readonly touched: { name: boolean; text: boolean };
}

function buildForm(snippet: Snippet | null): Form {
    const name = new Adw.EntryRow({
        title: _('Name'),
        text: snippet?.name ?? '',
        activates_default: true,
    });
    const nameGroup = new Adw.PreferencesGroup();
    nameGroup.add(name);
    const text = textField(snippet?.text ?? '');
    const textGroup = new Adw.PreferencesGroup({
        title: _('Text'),
        description: [
            _('Kompas stores it as plain text. Do not save passwords here.'),
            _(
                'A text that ends with a line break can run a command when you paste it in a terminal.',
            ),
        ].join('\n'),
    });
    textGroup.add(text.card);
    const problem = problemLabel();
    const touched = snippet !== null;
    return {
        box: formBox(nameGroup, textGroup, problem),
        name,
        text,
        problem,
        touched: { name: touched, text: touched },
    };
}

// The name is trimmed; the text is pasted exactly as written.
function readForm(form: Form, id: string): Snippet {
    return { id, name: form.name.text.trim(), text: form.text.buffer.text };
}

// Marks the invalid fields, says why, and returns true when the snippet can be saved. The id
// is not a field: savedId() repairs it.
function showProblems(form: Form): boolean {
    const problems = checkSnippet(readForm(form, ''), []);
    showSentences(form.problem, [
        { widget: form.name, sentence: form.touched.name ? nameSentence(problems.name) : null },
        {
            widget: form.text.card,
            sentence: form.touched.text ? textSentence(problems.text) : null,
        },
    ]);
    return problems.name === null && problems.text === null;
}

function watchForm(form: Form, save: Gtk.Button): void {
    const check = (): void => {
        save.sensitive = showProblems(form);
    };
    form.name.connect('changed', () => {
        form.touched.name = true;
        check();
    });
    form.text.buffer.connect('changed', () => {
        form.touched.text = true;
        check();
    });
    check();
}

// Adds a snippet when `snippet` is null, and changes or removes `snippet` otherwise.
function editSnippet(context: Context, snippet: Snippet | null): void {
    const { window, store } = context;
    const form = buildForm(snippet);
    const { dialog, save } =
        snippet === null
            ? buildDialog(_('Add Snippet'), _('Add'), form.box)
            : buildDialog(_('Edit Snippet'), _('Save'), form.box);
    save.connect('clicked', () => {
        const snippets = store.read();
        const id = savedId(snippets, snippet, () => GLib.uuid_string_random());
        store.write(changeSnippets(snippets, snippet, readForm(form, id)));
        dialog.close();
    });
    if (snippet !== null)
        form.box.append(
            removeGroup(dialog, _('Remove Snippet'), () => {
                removeWithUndo(window, store, snippet, _('Snippet removed'));
            }),
        );
    watchForm(form, save);
    dialog.focus_widget = form.name;
    dialog.present(window);
}

function snippetEntry(context: Context, snippet: Snippet): ListEntry {
    return {
        title: snippet.name,
        subtitle: firstLine(snippet.text),
        activate: () => {
            editSnippet(context, snippet);
        },
    };
}

/**
 * The snippets (docs/architecture.md section 10.9). The handler on `settings` is added to
 * `handlers`, which the window disconnects when it closes.
 */
export function snippetsGroup(
    window: Host,
    settings: Gio.Settings,
    handlers: number[],
): Adw.PreferencesGroup {
    const context = { window, store: snippetStore(settings) };
    return listGroup({
        title: _('Snippets'),
        description: _('Saved text that Kompas pastes. Find a snippet by its name, or type “;”.'),
        settings,
        keys: [SNIPPETS_KEY],
        handlers,
        add: () => {
            editSnippet(context, null);
        },
        entries: () => context.store.read().map((snippet) => snippetEntry(context, snippet)),
    });
}
