import Clutter from 'gi://Clutter';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { ClipThumbnails } from './clip-thumbnails.js';
import { keyRepeated } from './keys.js';
import type { ListMode } from './lib/action-list.js';
import { showsNoResults } from './lib/search-status.js';
import type { PopupFrame } from './popup-frame.js';
import type { SearchResults } from './result.js';
import type { View, ViewSwitch } from './sources/views.js';

/**
 * What the popup shows differently in the clipboard view (docs/architecture.md section
 * 10.12): the entry's hint, the status line and the thumbnails.
 */
export class PopupView {
    readonly thumbnails: ClipThumbnails;
    readonly #views: ViewSwitch;
    readonly #frame: PopupFrame;
    readonly #hint: string;
    readonly #noResults: string;

    constructor(views: ViewSwitch, frame: PopupFrame) {
        this.#views = views;
        this.#frame = frame;
        this.#hint = frame.entry.actor.hint_text ?? '';
        this.#noResults = frame.noResults.text;
        this.thumbnails = new ClipThumbnails(frame.scroll, frame.list);
        this.label();
    }

    get inClipboard(): boolean {
        return this.#views.view === 'clipboard';
    }

    // NOTE: docs/architecture.md section 10.12: in the clipboard view, Escape in the results
    // and a new press of Backspace in an empty entry go back to the normal search.
    /** Whether the key `symbol`, pressed in the results over `text`, leaves the view. */
    leaves(symbol: number, text: string): boolean {
        if (!this.inClipboard) return false;
        if (symbol === Clutter.KEY_Escape) return true;
        return symbol === Clutter.KEY_BackSpace && text === '' && !keyRepeated();
    }

    /** Switches the engine and the entry's hint; leaving the view drops its thumbnails. */
    show(view: View): void {
        this.#views.show(view);
        this.label();
    }

    /** Words the entry for the view shown, which closing the popup sets back. */
    label(): void {
        const clipboard = this.inClipboard;
        const { actor } = this.#frame.entry;
        const hint = clipboard ? _('Search clipboard history') : this.#hint;
        actor.hint_text = hint;
        // NOTE: the focused ClutterText has no name of its own, and St only relates the hint
        // to it as its description (update_hint_relation, src/st/st-entry.c, tag 51.2), as for
        // the overview's entry. The HIG asks every element for a short name.
        actor.clutter_text.accessible_name = clipboard ? hint : _('Search');
        if (!clipboard) this.thumbnails.clear();
    }

    // NOTE: docs/architecture.md sections 8.1 and 10.12: the action list hides the line, and
    // the view says when it has nothing to show at all.
    showStatus(mode: ListMode, query: string, found: SearchResults): void {
        const { noResults } = this.#frame;
        const empty = this.inClipboard && this.#views.historyEmpty;
        // Nothing is left to decode, and what was decoded goes with the items.
        if (empty) this.thumbnails.clear();
        noResults.text = empty ? _('Clipboard history is empty') : this.#noResults;
        noResults.visible =
            mode === 'results' && (empty || showsNoResults(query, found.matched, found.progress));
    }

    destroy(): void {
        this.thumbnails.destroy();
    }
}
