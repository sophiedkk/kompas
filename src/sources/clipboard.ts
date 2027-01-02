import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _, pgettext } from 'resource:///org/gnome/shell/extensions/extension.js';
import { formatTimeSpan } from 'resource:///org/gnome/shell/misc/dateUtils.js';

import { type ClipboardContent, setClipboard } from '../clipboard.js';
import { actionsFor, type ClipAction } from '../lib/actions.js';
import { canSaveAsSnippet, matchesWords, searchWords, snippetName } from '../lib/clip-view.js';
import type { ClipboardHistory, ClipItem } from '../lib/clipboard-history.js';
import { contained } from '../lib/contain.js';
import { History } from '../lib/history.js';
import { error, warn } from '../lib/log.js';
import { fold, matchRanges, type TextRange, wholeQuery } from '../lib/match.js';
import { SETTLED } from '../lib/search-status.js';
import { SNIPPETS_KEY } from '../lib/settings.js';
import { firstLine, parseSnippetEntries, previewText, toSnippetEntry } from '../lib/snippets.js';
import { showOsd } from '../osd.js';
import type { ActionContext, Answer, Picture, ResultCard, ResultItem, Source } from '../result.js';
import { CombinedSource } from './combined.js';
import type { OwnView } from './views.js';

const NOTHING: Answer = { results: [], progress: SETTLED };

/** What a row and the pane show of an item, cut once per opening. */
interface Shown {
    readonly name: string;
    readonly preview: string | null;
    readonly savable: boolean;
    readonly picture: Picture | null;
}

function shownOf(clip: ClipItem<GLib.Bytes>): Shown {
    if (clip.kind === 'image') {
        const { png, width, height } = clip;
        // Two numbers in the order of the message.
        const name = _('Image, %d × %d').replace('%d', String(width)).replace('%d', String(height));
        return { name, preview: null, savable: false, picture: { bytes: png, width, height } };
    }
    return {
        name: firstLine(clip.text) || _('Text'),
        preview: previewText(clip.text),
        savable: canSaveAsSnippet(clip.text),
        picture: null,
    };
}

// NOTE: formatTimeSpan in js/misc/dateUtils.js (tag 51.2) words a time span, translated with
// plural forms, as the file rows use it.
function age(copiedAt: number): string {
    return formatTimeSpan(GLib.DateTime.new_from_unix_local(Math.floor(copiedAt / 1000)));
}

/** Adds `text` as a snippet and says so (docs/architecture.md section 10.12). */
export function saveSnippet(
    settings: Pick<Gio.Settings, 'get_value' | 'set_value'>,
    text: string,
): void {
    const value: unknown = settings.get_value(SNIPPETS_KEY).deepUnpack();
    const snippet = { id: GLib.uuid_string_random(), name: snippetName(text, _('Text')), text };
    const entries = [...parseSnippetEntries(value), snippet].map(toSnippetEntry);
    const saved = settings.set_value(SNIPPETS_KEY, new GLib.Variant('a(sss)', entries));
    // The message never holds the text or the name.
    if (!saved) warn('clipboard view: saving a snippet failed');
    showOsd(
        new Gio.ThemedIcon({ name: 'text-x-generic-symbolic' }),
        saved ? _('Saved as snippet, in plain text') : _('Could not save the snippet'),
    );
}

/** What the source reads and writes. */
export interface ClipboardSourceParts {
    readonly settings: Gio.Settings;
    readonly history: ClipboardHistory<GLib.Bytes>;
}

/**
 * The rows of the clipboard view (docs/architecture.md section 10.12): the items that hold
 * every typed word, the newest first, in one card without a heading. It follows the history
 * while open.
 */
export class ClipboardSource implements Source {
    readonly name = 'clipboard history';
    readonly #settings: Gio.Settings;
    readonly #history: ClipboardHistory<GLib.Bytes>;
    #unsubscribe: (() => void) | null = null;
    #query = '';
    #answered: Answer = NOTHING;
    readonly #shown = new Map<string, Shown>();
    // A result is the same object while what it shows stays the same (section 6.4).
    readonly #items = new Map<
        string,
        { readonly key: string; readonly item: ResultItem<'clip'> }
    >();

    constructor({ settings, history }: ClipboardSourceParts) {
        this.#settings = settings;
        this.#history = history;
    }

    open(changed: () => void): void {
        this.#unsubscribe = this.#history.subscribe(() => {
            // The history calls this from its own change, which must go on for a failure.
            contained(
                'clipboard view update',
                () => {
                    this.#compute();
                    changed();
                },
                undefined,
                error,
            );
        });
    }

    search(query: string): void {
        this.#query = query;
        this.#compute();
    }

    answer(): Answer {
        return this.#answered;
    }

    /** No alias or hotkey names an item, so none resolves. */
    resolve(): null {
        return null;
    }

    close(): void {
        this.#unsubscribe?.();
        this.#unsubscribe = null;
        this.#query = '';
        this.#answered = NOTHING;
        this.#shown.clear();
        this.#items.clear();
    }

    #compute(): void {
        const clips = this.#history.items;
        this.#forgetGone(new Set(clips.map((clip) => clip.id)));
        const words = searchWords(this.#query);
        const imageWords = ['image', fold(pgettext('clipboard search word', 'image'))];
        // The entry's hint names the view, so the card has no heading (section 5.10).
        const card: ResultCard = { id: 'clipboard', heading: null };
        const at = { kind: 'card' as const, card };
        const results = clips
            .filter((clip) => matchesWords(clip, words, imageWords))
            .map((clip) => ({ item: this.#item(clip), at }));
        this.#answered = { results, progress: SETTLED };
    }

    // A removed item's text is not kept here either.
    #forgetGone(ids: ReadonlySet<string>): void {
        for (const map of [this.#shown, this.#items]) {
            for (const id of map.keys()) if (!ids.has(id)) map.delete(id);
        }
    }

    #item(clip: ClipItem<GLib.Bytes>): ResultItem<'clip'> {
        const shown = this.#shown.get(clip.id) ?? shownOf(clip);
        this.#shown.set(clip.id, shown);
        const highlights = matchRanges(shown.name, wholeQuery(this.#query));
        const when = age(clip.copiedAt);
        const key = JSON.stringify([highlights, when, clip.copiedAt]);
        const known = this.#items.get(clip.id);
        if (known?.key === key) return known.item;
        const item = this.#create(clip.id, shown, { highlights, description: when });
        this.#items.set(clip.id, { key, item });
        return item;
    }

    #create(
        id: string,
        shown: Shown,
        row: {
            readonly highlights: readonly TextRange[];
            readonly description: string;
        },
    ): ResultItem<'clip'> {
        const { picture, preview } = shown;
        return {
            id,
            kind: 'clip',
            name: shown.name,
            ...row,
            ...(preview === null ? {} : { previewText: preview }),
            ...(picture === null ? {} : { picture }),
            badge: null,
            // No specification governs the icons: our own design.
            gicon: Gio.ThemedIcon.new(
                picture === null ? 'text-x-generic-symbolic' : 'image-x-generic-symbolic',
            ),
            actions: actionsFor({ kind: 'clip', savable: shown.savable }),
            activate: (action: ClipAction, context: ActionContext): void => {
                this.#run(id, action, context);
            },
        };
    }

    // NOTE: docs/architecture.md section 10.12: an item gone since its row was drawn does
    // nothing, and using one moves it to the top.
    #run(id: string, action: ClipAction, context: ActionContext): void {
        switch (action) {
            case 'paste-clip':
                this.#use(id, (content) => {
                    context.pasteBack(content, { unrecorded: true });
                });
                return;
            case 'copy-clip':
                this.#use(id, (content) => {
                    setClipboard(content, { unrecorded: true });
                });
                return;
            case 'save-snippet': {
                const clip = this.#history.items.find((item) => item.id === id);
                if (clip?.kind === 'text') saveSnippet(this.#settings, clip.text);
                return;
            }
            case 'remove-clip':
                this.#history.remove(id);
                return;
            case 'toggle-preview':
                // The popup runs it (section 5.9).
                return;
        }
    }

    #use(id: string, write: (content: ClipboardContent) => void): void {
        const clip = this.#history.use(id);
        if (clip !== null) write(clip.kind === 'text' ? clip.text : clip.png);
    }
}

/**
 * The clipboard view (docs/architecture.md section 10.12). Its engine holds only the history
 * and records nothing, so what you type there goes nowhere else.
 */
export function clipboardView(parts: ClipboardSourceParts): OwnView {
    const engine = new CombinedSource({
        sources: [new ClipboardSource(parts)],
        picks: { history: new History(), record: () => undefined, forget: () => undefined },
        emptyState: () => ({ ids: [], limit: 0 }),
    });
    return {
        engine,
        hint: _('Search clipboard history'),
        status: () => (parts.history.items.length === 0 ? _('Clipboard history is empty') : null),
    };
}
