import Clutter from 'gi://Clutter';

import { Deferred } from './deferred.js';
import { ctrlHeld, listKey } from './keys.js';
import { type KeyOutcome, type ListMode, onListKey } from './lib/action-list.js';
import { chosenAction, chosenRow, opensView, type RunnableAction } from './lib/actions.js';
import { searching } from './lib/search-status.js';
import { moveSelection, QueryChoice, selectionIn } from './lib/selection.js';
import type { PopupFrame } from './popup-frame.js';
import { PopupIcons } from './popup-icons.js';
import { clickDropped, PopupRows, type RowClicks } from './popup-rows.js';
import { activateInPopup } from './popup-session.js';
import type { PopupView } from './popup-view.js';
import { PreviewPane } from './preview-pane.js';
import { NOTHING_FOUND, type ResultItem, type SearchResults } from './result.js';
import { RowList } from './row-list.js';
import { openPreferences, openSearch } from './run-action.js';
import type { SignalTracker } from './signal-tracker.js';
import type { ViewSwitch } from './sources/views.js';

/** What the list asks of the popup. */
export interface ContentHooks {
    /** Closes the popup and runs `action`, which can paste. */
    readonly run: (item: ResultItem, action: RunnableAction) => void;
    readonly close: () => void;
    readonly isOpen: () => boolean;
    /** Opens the preferences window, on the list of keys when `keys` is true (section 5.6). */
    readonly preferences: (keys: boolean) => void;
    /** Runs after the preview pane opened or closed, which changes the popup's size. */
    readonly resized: () => void;
}

/** What the list is made of. */
export interface ContentParts {
    readonly source: ViewSwitch;
    readonly frame: PopupFrame;
    /** The tracker of the popup's lifetime. */
    readonly signals: SignalTracker;
    readonly views: PopupView;
    readonly hooks: ContentHooks;
}

/**
 * The popup's list: the results of a search, the action list of one of them, the selection and
 * the preview pane (docs/architecture.md sections 5 and 7.1).
 */
export class PopupContent {
    readonly #source: ViewSwitch;
    readonly #frame: PopupFrame;
    readonly #views: PopupView;
    readonly #hooks: ContentHooks;
    readonly #view: RowList;
    readonly #preview: PreviewPane;
    readonly #choice = new QueryChoice();
    readonly #icons: PopupIcons;
    readonly #rows: PopupRows;
    readonly #deferred = new Deferred();
    #found: SearchResults = NOTHING_FOUND;
    // The result whose action list is shown, or null while the results are shown.
    #actionItem: ResultItem | null = null;

    constructor({ source, frame, signals, views, hooks }: ContentParts) {
        this.#source = source;
        this.#frame = frame;
        this.#views = views;
        this.#hooks = hooks;
        this.#view = new RowList(frame.list, frame.scroll, () => {
            this.#followSelection();
        });
        this.#preview = new PreviewPane(frame.content, frame.scroll);
        this.#icons = new PopupIcons(this.#view, this.#choice, frame);
        this.#rows = new PopupRows(
            {
                signals,
                list: frame.list,
                preview: this.#preview,
                thumbnails: views.thumbnails,
                deferred: this.#deferred,
                inView: () => views.inView,
            },
            this.#clicks(),
        );
    }

    /** The preview pane, which the layout sizes. */
    get preview(): PreviewPane {
        return this.#preview;
    }

    get found(): SearchResults {
        return this.#found;
    }

    // The mode follows #actionItem, so the two cannot disagree.
    get mode(): ListMode {
        return this.#actionItem === null ? 'results' : 'actions';
    }

    /** Runs the key `symbol`; false leaves it to the entry. */
    key(symbol: number): boolean {
        if (this.mode === 'results' && this.#icons.onKey(symbol, this.#found)) return true;
        const key = listKey(symbol);
        if (key === undefined) return false;
        this.#apply(onListKey(this.mode, key, this.#view.selected, this.#view.count));
        return true;
    }

    /** A motion over the list, which selects the result under the pointer (section 5.6). */
    hover(event: Clutter.Event): void {
        this.#icons.hover(event, this.#found);
    }

    keepSelectionInView(): void {
        this.#view.keepSelectionInView();
    }

    /** The popup closes: the next key or click acts on the results. */
    leaveActions(): void {
        this.#actionItem = null;
    }

    // close() runs these two as steps of their own, so one that throws leaves the other.
    cancelDeferred(): void {
        this.#deferred.cancel();
    }

    closePreview(): void {
        this.#preview.close();
    }

    // NOTE: docs/architecture.md section 10.12: a closed popup keeps its rows until the next
    // search, so those of a view go at once.
    forget(): void {
        this.#view.clear();
        this.#found = NOTHING_FOUND;
    }

    /** Runs before the popup destroys its actors, which hold the rows. */
    destroy(): void {
        this.#preview.destroy();
        this.#found = NOTHING_FOUND;
        this.#view.forget();
    }

    // Typing in the action list returns to the results and searches as usual.
    /** Searches for `text` and shows the results, from the top. */
    search(text: string): void {
        this.#deferred.cancel();
        this.#actionItem = null;
        this.#choice.reset();
        this.#found = this.#source.search(text, (update) => {
            this.#update(update);
        });
        this.#render();
        this.#view.scrollPosition = 0;
        this.#view.select(selectionIn(null, this.#found));
    }

    // NOTE: docs/architecture.md section 8.1: _updateSearchProgress in js/ui/search.js (tag
    // 51.2) shows "No results" once no provider is in progress; the action list hides it.
    #showStatus(): void {
        this.#views.showStatus(this.mode, this.#frame.entry.text, this.#found);
    }

    // NOTE: docs/architecture.md section 8.1: late results keep a row you chose and the scroll
    // position, and else select the top one. The action list keeps its rows, and the results
    // show the late ones when it closes.
    #update(found: SearchResults): void {
        if (!this.#hooks.isOpen()) return;
        const selectedId = this.#found.items[this.#view.selected]?.id ?? null;
        this.#found = found;
        if (this.mode === 'actions') {
            // NOTE: docs/architecture.md section 10.12: an item that is gone leaves its action
            // list, whose rows would still show its text.
            const id = this.#actionItem?.id;
            if (this.#views.inView && !found.items.some((item) => item.id === id))
                this.#showResults();
            return;
        }
        const next = this.#choice.afterChange(selectedId, this.#view.scrollPosition, found);
        this.#showFound();
        this.#view.scrollPosition = next.scroll;
        this.#view.select(next.selected, 'row');
    }

    // Another pane or monitor changes how many icons fit, so the engine cuts the row anew.
    /** Follows a sizing: a narrow list (section 5.10) and the icons on a line (section 5.12). */
    fit(narrow: boolean, tiles: number): void {
        this.#view.setNarrow(narrow);
        this.#icons.setColumns(tiles);
        const found = this.#source.setRowLimit(tiles);
        if (found === null) return;
        const item = this.#actionItem ?? this.#found.items[this.#view.selected];
        const last = this.#icons.droppedBy(item?.id ?? null, this.#found, found);
        this.#update(found);
        if (last !== null && this.mode === 'results') this.#view.select(last);
    }

    #render(): void {
        this.#view.clear();
        this.#showFound();
    }

    // Over rows that show already, a result that is the same object keeps its row (section 6.4).
    #showFound(): void {
        this.#view.render(this.#found, {
            row: (item, kind) => this.#rows.result(item, kind === 'row'),
            heading: (view, button) => {
                this.#rows.heading(view, button);
            },
        });
        this.#showStatus();
    }

    // NOTE: docs/architecture.md section 7.1: the action list replaces the results in place,
    // under a header row for the result. No specification governs this: our own design.
    // The action item is set before the rows change, and with it the mode; the rows hold no key focus (section 4.4).
    #showActions(index: number): void {
        const item = this.#found.items[index];
        // The row of a view that has nothing to run yet has no action (section 10.13).
        if (item === undefined || item.actions.length === 0) return;
        this.#choice.make();
        this.#icons.showingActions();
        this.#actionItem = item;
        this.#view.showActions(
            this.#rows.header(item),
            item.actions.map((action, row) => this.#rows.action(item, action, row)),
        );
        this.#showStatus();
        this.#view.select(moveSelection(-1, 1, this.#view.count));
    }

    #showResults(): void {
        const id = this.#actionItem?.id ?? null;
        this.#actionItem = null;
        this.#render();
        this.#view.select(this.#icons.backFromActions(id, this.#found));
    }

    // NOTE: docs/architecture.md section 4.4: the widget that emitted `clicked` is destroyed
    // when the rows swap, so a swap after a click runs from an idle callback. close() and
    // search() cancel it, so it runs only while the popup is open.
    #clicks(): RowClicks {
        return {
            run: (item, action) => {
                this.#run(item, action);
            },
            showActions: (item) => {
                this.#deferred.run('showing actions', () => {
                    const index = this.#found.items.indexOf(item);
                    if (!clickDropped(this.mode, index)) this.#showActions(index);
                });
            },
            showResults: () => {
                this.#deferred.run('returning to the results', () => {
                    if (this.mode === 'actions') this.#showResults();
                });
            },
            actionItem: () => this.#actionItem,
            runAction: (index) => {
                this.#runAction(index);
            },
            openSearch: (search) => {
                openSearch(search, () => {
                    this.#hooks.close();
                });
            },
        };
    }

    #activate(index: number, ctrl: boolean): void {
        const item = this.#found.items[index];
        if (item === undefined) return;
        const action = chosenAction(item.actions, ctrl);
        if (action !== null) this.#run(item, action);
    }

    #runAction(index: number): void {
        const item = this.#actionItem;
        const action = item?.actions[index];
        if (item === null || action === undefined) return;
        if (action === 'forget-picks')
            // NOTE: docs/architecture.md section 8.5: the popup stays open and shows the new
            // order for the same query, with the same result selected when it is listed.
            this.#deferred.run('forgetting picks', () => {
                this.#found = this.#source.forget(item.id) ?? this.#found;
                this.#showResults();
            });
        else if (action !== 'toggle-preview') this.#run(item, action);
        // NOTE: docs/architecture.md section 5.9: the popup runs this one itself, from the
        // idle callback of section 7.1: no activate(), paste session, overview or pick.
        else
            this.#deferred.run('toggling the preview', () => {
                this.#togglePreview();
                this.#showResults();
            });
    }

    // A click runs the row it lands on, so only a key press reads Ctrl here.
    #runKeyedRow(selected: number): void {
        this.#runAction(chosenRow(this.#actionItem?.actions ?? [], selected, ctrlHeld()));
    }

    #togglePreview(): void {
        this.#preview.toggle();
        this.#hooks.resized();
        // In the action list, the row's label follows the pane.
        const item = this.#actionItem;
        const index = item?.actions.indexOf('toggle-preview') ?? -1;
        if (item !== null && index !== -1)
            this.#view.replace(index, this.#rows.action(item, 'toggle-preview', index));
        this.#view.keepSelectionInView();
    }

    #followSelection(): void {
        const item = this.#actionItem ?? this.#found.items[this.#view.selected] ?? null;
        this.#preview.follow(item, this.#view.selectedRow, searching(this.#found.progress));
    }

    #run(item: ResultItem, action: RunnableAction): void {
        // NOTE: docs/architecture.md section 10.12: the popup stays open for these, with its
        // paste session.
        if (opensView(action)) activateInPopup(item, action);
        else if (action === 'remove-clip') this.#removeClip(item);
        else this.#hooks.run(item, action);
    }

    // The item below the removed one takes its place.
    #removeClip(item: ResultItem): void {
        const index = this.#found.items.findIndex((other) => other.id === item.id);
        if (this.mode === 'actions') this.#showResults();
        activateInPopup(item, 'remove-clip');
        this.#choice.make();
        this.#view.select(Math.min(index, this.#view.count - 1));
    }

    #apply(outcome: KeyOutcome): void {
        switch (outcome.kind) {
            case 'move':
                this.#choice.make();
                this.#view.select(outcome.selected);
                break;
            case 'run':
                if (this.mode === 'actions') this.#runKeyedRow(outcome.selected);
                else this.#activate(outcome.selected, ctrlHeld());
                break;
            case 'show-actions':
                this.#showActions(outcome.selected);
                break;
            case 'show-results':
                this.#showResults();
                break;
            case 'close':
                this.#hooks.close();
                break;
            case 'toggle-preview':
                this.#togglePreview();
                break;
            case 'page':
                this.#icons.page(outcome.step, this.mode === 'results' ? this.#found : null);
                break;
            case 'preferences':
                openPreferences(this.#hooks, this.#hooks.preferences, outcome.keys);
                break;
            case 'none':
                break;
        }
    }
}
