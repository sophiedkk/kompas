import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { TEXT_BYTES, typedText } from '../lib/script-text.js';
import { SETTLED } from '../lib/search-status.js';
import { shownTyped } from '../lib/shown-text.js';
import type { Engine, ResultItem, SearchResults } from '../result.js';
import { SCRIPT_ICON } from '../script-messages.js';
import type { OwnView } from './views.js';

// A fixed id, so no text reaches a log (section 4.6).
const ROW_ID = 'script-text';

/** A script that asks for text, as its view shows it. */
export interface AskingScript {
    readonly fileName: string;
    readonly title: string;
    /** The cleaned hint, which can be empty. */
    readonly hint: string;
}

// NOTE: docs/architecture.md section 10.13: the one row, without an action while there is
// nothing to run, so Enter and a click do nothing.
function textRow(title: string, typed: string, run: (text: string) => void): ResultItem<'script'> {
    const { text, tooLong } = typedText(typed);
    return {
        id: ROW_ID,
        kind: 'script',
        // A function, so a `$` in the title is not read as a replacement pattern.
        name: _('Run %s').replace('%s', () => title),
        highlights: [],
        description: text === '' ? null : shownTyped(text),
        badge: null,
        gicon: Gio.ThemedIcon.new(SCRIPT_ICON),
        actions: text === '' || tooLong ? [] : ['run-script'],
        activate(): void {
            run(text);
        },
    };
}

// It searches nothing: no source, no pick history and no alias sees what is typed.
class ScriptTextEngine implements Engine {
    readonly #title: string;
    readonly #run: (text: string) => void;

    constructor(title: string, run: (text: string) => void) {
        this.#title = title;
        this.#run = run;
    }

    open(): void {
        // Nothing to follow while the view shows.
    }

    search(query: string): SearchResults {
        const items = [textRow(this.#title, query, this.#run)];
        const card = { id: ROW_ID, heading: null };
        return {
            items,
            parts: [{ key: `card:${card.id}`, kind: 'card', card, items }],
            matched: items.length,
            selectable: items.length,
            progress: SETTLED,
            searches: new Map(),
            more: new Map(),
        };
    }

    resolve(): ResultItem | null {
        return null;
    }

    setRowLimit(): SearchResults | null {
        return null;
    }

    forget(): SearchResults | null {
        return null;
    }

    close(): void {
        // Nothing is kept: each row holds its own text.
    }
}

/** The view that asks for the text of `script`; `run` gets the text when you press Enter. */
export function scriptTextView(script: AskingScript, run: (text: string) => void): OwnView {
    return {
        engine: new ScriptTextEngine(script.title, run),
        hint: script.hint === '' ? _('Type the text') : script.hint,
        // One character more than the limit, so a paste that is cut is still over it.
        entryLength: TEXT_BYTES + 1,
        status: (query) => (typedText(query).tooLong ? _('The text is longer than 4 KiB') : null),
    };
}
