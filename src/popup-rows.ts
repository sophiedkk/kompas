import Clutter from 'gi://Clutter';
import type St from 'gi://St';

import type { HeadingView } from './cards.js';
import type { ClipThumbnails } from './clip-thumbnails.js';
import type { Deferred } from './deferred.js';
import { type ActionId, chosenAction, type ForgetAction, opensView } from './lib/actions.js';
import { droppedSecondaryClick, type ListMode } from './lib/action-list.js';
import { logLine } from './lib/log.js';
import { ctrlHeld } from './keys.js';
import type { PreviewPane } from './preview-pane.js';
import type { CardSearch, ResultItem } from './result.js';
import { makeActionHeader, makeActionRow, makeResultRow } from './rows.js';
import { makeResultTile } from './tiles.js';
import type { SignalTracker } from './signal-tracker.js';

/** What a click on a row asks of the popup. */
export interface RowClicks {
    run(item: ResultItem, action: Exclude<ActionId, ForgetAction>): void;
    /** A secondary click, which the popup answers from an idle callback. */
    showActions(item: ResultItem): void;
    showResults(): void;
    /** The result whose action list is shown. */
    actionItem(): ResultItem | null;
    runAction(index: number): void;
    /** A click on the heading of a card that opens an app (section 5.11). */
    openSearch(search: CardSearch): void;
}

/** What the rows are made with. */
export interface RowParts {
    readonly signals: SignalTracker;
    readonly list: St.BoxLayout;
    readonly preview: PreviewPane;
    readonly thumbnails: ClipThumbnails;
    readonly deferred: Deferred;
    /** True while the popup shows a view of its own. */
    readonly inView: () => boolean;
}

/** Makes the popup's rows and connects their clicks (docs/architecture.md section 7.1). */
export class PopupRows {
    readonly #parts: RowParts;
    readonly #clicks: RowClicks;

    constructor(parts: RowParts, clicks: RowClicks) {
        this.#parts = parts;
        this.#clicks = clicks;
    }

    /** A result's row, or its tile in the row of icons. */
    result(item: ResultItem, tile: boolean): St.Button {
        const row = tile ? makeResultTile(item) : makeResultRow(item);
        this.#parts.thumbnails.watch(row, item);
        // NOTE: js/ui/environment.js (tag 51.2) registers Clutter.Actor as destroyable,
        // so destroying a row on the next render disconnects its handler.
        this.#parts.signals.connectToOwned(row, 'clicked', (_row, button) => {
            if (button === Clutter.BUTTON_SECONDARY) this.#clicks.showActions(item);
            else this.#activate(item);
        });
        return row;
    }

    /** Connects the click of a card's heading, which reads what it holds then. */
    heading(view: HeadingView, button: St.Button): void {
        this.#parts.signals.connectToOwned(button, 'clicked', () => {
            if (view.search !== null) this.#clicks.openSearch(view.search);
        });
    }

    header(item: ResultItem): St.Button {
        const header = makeActionHeader(item, this.#parts.list.get_text_direction());
        this.#parts.thumbnails.watch(header, item);
        this.#parts.signals.connectToOwned(header, 'clicked', () => {
            this.#clicks.showResults();
        });
        return header;
    }

    action(item: ResultItem, action: ActionId, index: number): St.Button {
        const row = makeActionRow(action, item, this.#parts.preview.isOpen);
        this.#parts.signals.connectToOwned(row, 'clicked', () => {
            this.#afterClick(this.#clicks.actionItem()?.actions[index], () => {
                this.#clicks.runAction(index);
            });
        });
        return row;
    }

    #activate(item: ResultItem): void {
        // Ctrl is read now: an idle callback has no current event.
        const action = chosenAction(item.actions, ctrlHeld());
        if (action === null) return;
        this.#afterClick(action, () => {
            this.#clicks.run(item, action);
        });
    }

    // NOTE: docs/architecture.md section 10.12: closing a view destroys its rows, and opening
    // one replaces the rows, so neither runs inside a row's own `clicked` handler.
    #afterClick(action: ActionId | undefined, run: () => void): void {
        if (this.#parts.inView() || (action !== undefined && opensView(action)))
            this.#parts.deferred.run('running a clicked action', run);
        else run();
    }
}

/** Whether a secondary click comes too late to show the actions of row `index`; it logs why. */
export function clickDropped(mode: ListMode, index: number): boolean {
    const dropped = droppedSecondaryClick(mode, index);
    if (dropped !== null) console.log(logLine(`secondary click dropped: ${dropped}`));
    return dropped !== null;
}
