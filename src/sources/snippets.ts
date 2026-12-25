import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { setClipboard } from '../clipboard.js';
import { actionsFor, type SnippetAction } from '../lib/actions.js';
import { warn } from '../lib/log.js';
import { matchRanges, type TextRange } from '../lib/match.js';
import type { Placed, Position } from '../lib/merge.js';
import { snippetResultId } from '../lib/result-id.js';
import { SETTLED } from '../lib/search-status.js';
import { SNIPPETS_KEY } from '../lib/settings.js';
import {
    firstLine,
    parseSnippetEntries,
    previewText,
    rankSnippets,
    type ReadSnippets,
    readSnippets,
    type Snippet,
    snippetQuery,
} from '../lib/snippets.js';
import type { ActionContext, Answer, ResultItem, Source } from '../result.js';

const NOTHING: Answer = { results: [], progress: SETTLED };

/** What a row and the pane show of a snippet's text. */
interface Shown {
    readonly line: string;
    readonly preview: string;
}

function createItem(
    snippet: Snippet,
    shown: Shown,
    highlights: readonly TextRange[],
): ResultItem<'snippet'> {
    const { text } = snippet;
    return {
        id: snippetResultId(snippet.id),
        kind: 'snippet',
        name: snippet.name,
        highlights,
        description: shown.line,
        previewText: shown.preview,
        badge: { text: _('Snippet'), active: false },
        // No specification governs the icon: our own design.
        gicon: Gio.ThemedIcon.new('text-x-generic-symbolic'),
        group: null,
        actions: actionsFor({ kind: 'snippet' }),
        activate(action: SnippetAction, context: ActionContext): void {
            switch (action) {
                case 'paste':
                    context.pasteBack(text, { unrecorded: true });
                    return;
                case 'copy':
                    setClipboard(text, { unrecorded: true });
                    return;
                case 'set-alias':
                case 'set-hotkey':
                    // The engine runs them (docs/architecture.md section 10.10).
                    return;
            }
        },
    };
}

/**
 * Snippet rows (docs/architecture.md section 10.9): behind `;` every snippet or those whose
 * name matches, listed first, and otherwise the snippets whose name matches.
 */
export class SnippetSource implements Source {
    readonly name = 'snippets';
    readonly #settings: Gio.Settings;
    // The setting as read on this opening, or null while the popup is closed.
    #snippets: readonly Snippet[] | null = null;
    #answered: Answer = NOTHING;
    // A text is cut once per opening, not on each keystroke.
    readonly #shown = new Map<Snippet, Shown>();
    // A result is the same object while its highlights stay the same (section 6.4).
    readonly #items = new Map<
        Snippet,
        { readonly key: string; readonly item: ResultItem<'snippet'> }
    >();

    constructor(settings: Gio.Settings) {
        this.#settings = settings;
    }

    open(): void {
        const { snippets, skipped } = this.#read();
        this.#snippets = snippets;
        // A count only: a name or a text is the user's own.
        if (skipped > 0) warn(`snippets: skipped ${String(skipped)} invalid snippets`);
    }

    search(query: string): void {
        const snippets = this.#snippets ?? [];
        const behindPrefix = snippetQuery(query);
        const typed = behindPrefix ?? query;
        // `;` alone names none, so it lists them all.
        const found: { readonly snippet: Snippet; readonly at: Position }[] =
            behindPrefix === ''
                ? snippets.map((snippet) => ({ snippet, at: { kind: 'first' } }))
                : rankSnippets(typed, snippets).map(({ snippet, tier }) => ({
                      snippet,
                      at: behindPrefix === null ? { kind: 'match', tier } : { kind: 'first' },
                  }));
        const results: Placed<ResultItem>[] = found.map(({ snippet, at }) => ({
            item: this.#item(snippet, matchRanges(snippet.name, typed)),
            at,
        }));
        this.#answered = { results, progress: SETTLED };
    }

    answer(): Answer {
        return this.#answered;
    }

    // NOTE: docs/architecture.md section 10.10: a result resolves with the popup closed too.
    resolve(id: string): ResultItem | null {
        const snippets = this.#snippets ?? this.#read().snippets;
        const snippet = snippets.find((candidate) => snippetResultId(candidate.id) === id);
        if (snippet === undefined) return null;
        return this.#snippets === null
            ? createItem(snippet, this.#cut(snippet), [])
            : this.#item(snippet, []);
    }

    close(): void {
        this.#snippets = null;
        this.#answered = NOTHING;
        this.#shown.clear();
        this.#items.clear();
    }

    #read(): ReadSnippets {
        const value: unknown = this.#settings.get_value(SNIPPETS_KEY).deepUnpack();
        return readSnippets(parseSnippetEntries(value));
    }

    #cut(snippet: Snippet): Shown {
        return { line: firstLine(snippet.text), preview: previewText(snippet.text) };
    }

    #item(snippet: Snippet, highlights: readonly TextRange[]): ResultItem<'snippet'> {
        const key = JSON.stringify(highlights);
        const known = this.#items.get(snippet);
        if (known?.key === key) return known.item;
        const shown = this.#shown.get(snippet) ?? this.#cut(snippet);
        this.#shown.set(snippet, shown);
        const item = createItem(snippet, shown, highlights);
        this.#items.set(snippet, { key, item });
        return item;
    }
}
