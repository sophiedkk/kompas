import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { ClipThumbnails } from './clip-thumbnails.js';
import { keyRepeated } from './keys.js';
import type { ListMode } from './lib/action-list.js';
import { heardLine, showsNoResults } from './lib/search-status.js';
import type { PopupFrame } from './popup-frame.js';
import type { SearchResults } from './result.js';
import type { OwnView, ViewSwitch } from './sources/views.js';

/** What the view asks of the popup. */
export interface ViewHooks {
    /** Runs the query of an entry that is empty already. */
    readonly search: () => void;
    /** Runs after the status line changed. */
    readonly resized: () => void;
}

/**
 * What the popup shows differently in a view of its own (docs/architecture.md sections 10.12
 * and 10.13): the entry's hint and length, the status line and the thumbnails. It tells a
 * screen reader the status line and a new view's hint (section 5.15).
 */
export class PopupView {
    readonly thumbnails: ClipThumbnails;
    readonly #views: ViewSwitch;
    readonly #frame: PopupFrame;
    readonly #hint: string;
    readonly #noResults: string;
    readonly #hooks: ViewHooks;
    // The status line a screen reader has heard, and a view's hint it has yet to hear.
    #heard: string | null = null;
    #hintDue: string | null = null;

    constructor(views: ViewSwitch, frame: PopupFrame, hooks: ViewHooks) {
        this.#hooks = hooks;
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
        this.#hintDue = view?.hint ?? null;
        this.empty();
    }

    // NOTE: docs/architecture.md section 5.15: nothing is said before the entry has the focus,
    // because Orca reads the focus change over it.
    /** Tells a screen reader the status line and the hint it has not heard yet. */
    speak(found: SearchResults): void {
        const { box, entry, noResults } = this.#frame;
        if (global.stage.key_focus !== entry.actor.clutter_text) return;
        const line = noResults.visible ? noResults.text : null;
        const due = [this.#hintDue, line === this.#heard ? null : line].filter(
            (text) => text !== null,
        );
        this.#heard = heardLine(this.#heard, line, found.progress);
        this.#hintDue = null;
        // Both in one, because Orca drops a second event that follows at once. The text is
        // never logged: a view's hint is a script's.
        if (due.length > 0)
            box.get_accessible().emit('notification', due.join('\n'), Atk.Live.POLITE);
    }

    /** Empties the entry, which searches, and words it for the view shown. */
    empty(): void {
        const { entry } = this.#frame;
        // A fresh list: a screen reader hears its status line, whatever it heard before.
        this.#heard = null;
        // set_text('') emits text-changed, which searches, only when the text changes.
        if (entry.text === '') this.#hooks.search();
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
        this.#hooks.resized();
        this.speak(found);
    }

    destroy(): void {
        this.thumbnails.destroy();
    }
}
