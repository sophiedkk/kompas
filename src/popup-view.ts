import Clutter from 'gi://Clutter';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { ClipThumbnails } from './clip-thumbnails.js';
import { keyRepeated } from './keys.js';
import type { ListMode } from './lib/action-list.js';
import { showsNoResults } from './lib/search-status.js';
import type { PopupFrame } from './popup-frame.js';
import type { SearchResults } from './result.js';
import type { OwnView, ViewSwitch } from './sources/views.js';

/**
 * What the popup shows differently in a view of its own (docs/architecture.md sections 10.12
 * and 10.13): the entry's hint and length, the status line and the thumbnails.
 */
export class PopupView {
    readonly thumbnails: ClipThumbnails;
    readonly #views: ViewSwitch;
    readonly #frame: PopupFrame;
    readonly #hint: string;
    readonly #noResults: string;
    readonly #search: () => void;

    /** `search` runs the query of an entry that is empty already. */
    constructor(views: ViewSwitch, frame: PopupFrame, search: () => void) {
        this.#search = search;
        this.#views = views;
        this.#frame = frame;
        this.#hint = frame.entry.actor.hint_text ?? '';
        this.#noResults = frame.noResults.text;
        this.thumbnails = new ClipThumbnails(frame.scroll, frame.list);
        this.label();
    }

    get inView(): boolean {
        return this.#views.view !== null;
    }

    // NOTE: docs/architecture.md section 10.12: in a view, Escape in the results and a new
    // press of Backspace in an empty entry go back to the normal search.
    /** Whether the key `symbol`, pressed in the results over `text`, leaves the view. */
    leaves(symbol: number, text: string): boolean {
        if (!this.inView) return false;
        if (symbol === Clutter.KEY_Escape) return true;
        return symbol === Clutter.KEY_BackSpace && text === '' && !keyRepeated();
    }

    /** Switches the engine alone, before the popup opens or after it failed to. */
    show(view: OwnView | null): void {
        this.#views.show(view);
    }

    // NOTE: docs/architecture.md section 10.12: the view switches before the entry empties, so
    // text typed in a view never reaches the normal search.
    enter(view: OwnView | null): void {
        this.show(view);
        this.empty();
    }

    /** Empties the entry, which searches, and words it for the view shown. */
    empty(): void {
        const { entry } = this.#frame;
        // set_text('') emits text-changed, which searches, only when the text changes.
        if (entry.text === '') this.#search();
        else entry.actor.set_text('');
        this.label();
    }

    /** Words the empty entry for the view shown; leaving a view drops its thumbnails. */
    label(): void {
        const view = this.#views.view;
        const { entry } = this.#frame;
        const { actor } = entry;
        // NOTE: clutter_text_buffer_set_max_length (clutter-text-buffer.c, Mutter 51.2) cuts
        // a longer text, so the limit changes only over the emptied entry.
        entry.limit(view?.entryLength);
        actor.hint_text = view?.hint ?? this.#hint;
        // NOTE: the focused ClutterText has no name of its own, and St only relates the hint
        // to it as its description (update_hint_relation, src/st/st-entry.c, tag 51.2), as for
        // the overview's entry. The HIG asks every element for a short name.
        actor.clutter_text.accessible_name = view?.hint ?? _('Search');
        if (view === null) this.thumbnails.clear();
    }

    // NOTE: docs/architecture.md sections 8.1 and 10.12: the action list hides the line, and a
    // view says when it has nothing to show or can't run what you typed.
    showStatus(mode: ListMode, query: string, found: SearchResults): void {
        const { noResults } = this.#frame;
        const message = this.#views.view?.status(query) ?? null;
        // Nothing is left to decode, and what was decoded goes with the items.
        if (message !== null) this.thumbnails.clear();
        noResults.text = message ?? this.#noResults;
        noResults.visible =
            mode === 'results' &&
            (message !== null || showsNoResults(query, found.matched, found.progress));
    }

    destroy(): void {
        this.thumbnails.destroy();
    }
}
