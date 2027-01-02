// The popup is one object with one state, which the modules around it already take apart.
// TODO(#290): split this file.
/* eslint-disable max-lines -- see above */
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { type KeyOutcome, type ListMode, onListKey } from './lib/action-list.js';
import { contained } from './lib/contain.js';
import { error } from './lib/log.js';
import {
    type ActionId,
    chosenAction,
    chosenRow,
    type ForgetAction,
    opensView,
} from './lib/actions.js';
import { Deferred } from './deferred.js';
import type { PopupEntry } from './entry.js';
import { ctrlHeld, inputMethodsKey, listKey, pressedSymbol } from './keys.js';
import { PopupIcons } from './popup-icons.js';
import { makeFrame } from './popup-frame.js';
import { PopupLayout } from './popup-layout.js';
import { clickDropped, PopupRows, type RowClicks } from './popup-rows.js';
import { PopupView } from './popup-view.js';
import { activateInPopup, PopupSession, popIfHeld } from './popup-session.js';
import { watchOpenPopup } from './popup-watch.js';
import { connectPopup, type PopupHooks } from './popup-wiring.js';
import { PreviewPane } from './preview-pane.js';
import { RowList } from './row-list.js';
import { chooseMonitor } from './monitor.js';
import { openPreferences, openSearch } from './run-action.js';
import { searching } from './lib/search-status.js';
import { moveSelection, QueryChoice, selectionIn } from './lib/selection.js';
import type { PasteBack } from './paste-back.js';
import { NOTHING_FOUND, type ResultItem, type SearchResults } from './result.js';
import { SignalTracker } from './signal-tracker.js';
import type { OwnView, ViewSwitch } from './sources/views.js';

type State = 'closed' | 'open' | 'closing';

/** The Kompas popup: an entry with a result list below it (docs/architecture.md section 5). */
export class Popup {
    readonly #source: ViewSwitch;
    readonly #layout: PopupLayout;
    readonly #signals = new SignalTracker();
    readonly #openSignals = new SignalTracker();
    readonly #root: St.Widget;
    readonly #entry: PopupEntry;
    readonly #list: St.BoxLayout;
    readonly #view: RowList;
    readonly #preview: PreviewPane;
    readonly #choice = new QueryChoice();
    readonly #views: PopupView;
    readonly #rows: PopupRows;
    readonly #deferred = new Deferred();
    #state: State = 'closed';
    // NOTE: docs/architecture.md section 4.4: the one lifecycle flag, because destroy() runs
    // from uiGroup's destroy at shell exit and again from disable().
    #destroyed = false;
    #grab: Clutter.Grab | null = null;
    #found: SearchResults = NOTHING_FOUND;
    // The result whose action list is shown, or null while the results are shown.
    #actionItem: ResultItem | null = null;
    readonly #session: PopupSession;
    readonly #preferences: (keys: boolean) => void;
    #opening = 0;
    readonly #icons: PopupIcons;

    /** `paster` runs paste back (section 7.2). */
    constructor(source: ViewSwitch, paster: PasteBack, hooks: PopupHooks) {
        this.#source = source;
        this.#session = new PopupSession(paster);
        this.#preferences = hooks.preferences;

        const frame = makeFrame();
        this.#root = frame.root;
        this.#entry = frame.entry;
        this.#list = frame.list;
        this.#view = new RowList(frame.list, frame.scroll, () => {
            this.#followSelection();
        });
        this.#preview = new PreviewPane(frame.content, frame.scroll);
        this.#icons = new PopupIcons(this.#view, this.#choice, frame);
        this.#layout = new PopupLayout(frame, this.#preview, hooks.size, (narrow, tiles) => {
            this.#view.setNarrow(narrow);
            this.#fitIcons(tiles);
        });
        this.#views = new PopupView(source, frame, {
            search: () => {
                this.#search();
            },
            // The status line takes room from the list.
            resized: () => {
                this.#layout.fitHeight();
            },
        });
        this.#rows = new PopupRows(
            {
                signals: this.#signals,
                list: this.#list,
                preview: this.#preview,
                thumbnails: this.#views.thumbnails,
                deferred: this.#deferred,
                inView: () => this.#views.inView,
            },
            this.#clicks(),
        );

        connectPopup(this.#signals, frame, {
            key: (keys) => this.#onKeyPress(keys),
            textChanged: () => {
                // close() empties the entry of a view, which searches nothing.
                if (this.#state !== 'closing') this.#search();
            },
            pressedOutside: () => {
                this.close();
            },
            motion: (event) => {
                this.#icons.hover(event, this.#found);
            },
            shellExits: () => {
                this.destroy();
            },
        });
    }

    // The mode follows #actionItem, so the two cannot disagree.
    get #mode(): ListMode {
        return this.#actionItem === null ? 'results' : 'actions';
    }

    get isOpen(): boolean {
        return this.#state === 'open';
    }

    get resultIds(): readonly string[] {
        return this.#found.items.map((item) => item.id);
    }

    /** True while a provider asked for the current query has not answered (section 8.1). */
    get searching(): boolean {
        return searching(this.#found.progress);
    }

    open(): void {
        if (this.#state !== 'closed') return;
        // NOTE: docs/architecture.md section 5.3: chosen before the grab, by the focus as it is.
        if (!chooseMonitor()) return;

        this.#state = 'open';
        const opening = ++this.#opening;
        // Any step below can run a handler that closes or reopens the popup, so
        // each one checks that this call still owns the open state.
        const current = (): boolean => this.#state === 'open' && this.#opening === opening;
        contained(
            'opening the popup',
            () => {
                this.#show(current);
            },
            undefined,
            (message) => {
                error(message);
                if (current()) this.close();
            },
        );
    }

    #show(current: () => boolean): void {
        // NOTE: docs/architecture.md section 7.2, step 1: the focus window is stored and the
        // virtual keyboard created before the grab, so the seat has a keyboard while you type.
        this.#session.begin();
        this.#layout.applyStyle();
        // addTopChrome put the root on top when Kompas started; chrome added since sits above it.
        Main.layoutManager.uiGroup.set_child_above_sibling(this.#root, null);
        this.#root.show();
        this.#layout.open();
        this.#source.open();
        this.#views.empty();
        if (!current()) return;

        // NOTE: docs/architecture.md section 5.5: POPUP keeps the toggle shortcut
        // allowed during the grab (js/ui/main.js and windowManager.js, tag 51.2).
        const grab = Main.pushModal(this.#root, { actionMode: Shell.ActionMode.POPUP });
        if (!current()) {
            popIfHeld(grab);
            return;
        }
        this.#grab = grab;
        this.#entry.actor.grab_key_focus();
        if (!current()) return;
        this.#views.speak(this.#found);

        watchOpenPopup(this.#openSignals, {
            root: this.#root,
            entry: this.#entry,
            layout: this.#layout,
            view: this.#view,
            close: () => {
                this.close();
            },
        });
    }

    /** Whether the open popup holds text you typed or a word you compose (section 10.13). */
    get holdsText(): boolean {
        if (this.#state !== 'open') return false;
        return this.#entry.text !== '' || this.#entry.actor.clutter_text.has_preedit();
    }

    /**
     * Opens the popup in `view`, or switches the open one to it. False when the popup can't
     * open.
     */
    openView(view: OwnView): boolean {
        if (this.#state === 'open') this.#views.enter(view);
        else if (this.#state === 'closed') {
            this.#views.show(view);
            this.open();
            // Without a monitor the popup stays closed, and so in the normal view.
            if (!this.isOpen) this.#views.show(null);
        }
        return this.isOpen;
    }

    close(): void {
        if (this.#state !== 'open') return;
        this.#state = 'closing';
        const viewed = this.#views.inView;
        const grab = this.#grab;
        this.#grab = null;
        this.#actionItem = null;
        // NOTE: docs/architecture.md section 5.5: a step that throws leaves the others to run,
        // so the layer over the screen always goes, and with it the grab.
        const steps = [
            () => {
                this.#openSignals.disconnectAll();
            },
            // NOTE: docs/architecture.md section 5.5: the entry menu's grab sits above Kompas's,
            // so the menu closes first and its popModal returns the focus to the entry.
            () => {
                this.#entry.closeMenu();
            },
            () => {
                this.#deferred.cancel();
            },
            () => {
                this.#preview.close();
            },
            () => {
                if (grab !== null) popIfHeld(grab);
            },
            () => {
                this.#root.hide();
            },
            () => {
                this.#entry.releaseFocus();
            },
            () => {
                this.#source.close();
            },
            () => {
                if (viewed) this.#forgetView();
            },
            () => {
                this.#session.end();
            },
        ];
        for (const step of steps) contained('closing the popup', step, undefined, error);
        this.#state = 'closed';
    }

    // NOTE: docs/architecture.md section 10.12: a closed popup keeps its rows until the next
    // search, so those of a view go at once, with what was typed in it.
    #forgetView(): void {
        this.#view.clear();
        this.#found = NOTHING_FOUND;
        this.#entry.actor.set_text('');
        this.#views.label();
    }

    toggle(): void {
        if (this.#state === 'open') this.close();
        else this.open();
    }

    setQuery(text: string): void {
        this.#entry.actor.set_text(text);
    }

    destroy(): void {
        if (this.#destroyed) return;
        this.#destroyed = true;
        this.close();
        this.#preview.destroy();
        this.#signals.disconnectAll();
        this.#views.destroy();
        this.#entry.destroy();
        Main.layoutManager.removeChrome(this.#root);
        this.#root.destroy();
        this.#found = NOTHING_FOUND;
        this.#view.forget();
    }

    // Typing in the action list returns to the results and searches as usual.
    #search(): void {
        this.#deferred.cancel();
        this.#actionItem = null;
        this.#choice.reset();
        this.#found = this.#source.search(this.#entry.text, (update) => {
            this.#update(update);
        });
        this.#render();
        this.#view.scrollPosition = 0;
        this.#view.select(selectionIn(null, this.#found));
    }

    // NOTE: docs/architecture.md section 8.1: _updateSearchProgress in js/ui/search.js (tag
    // 51.2) shows "No results" once no provider is in progress; the action list hides it.
    #showStatus(): void {
        this.#views.showStatus(this.#mode, this.#entry.text, this.#found);
    }

    // NOTE: docs/architecture.md section 8.1: late results keep a row you chose and the scroll
    // position, and else select the top one. The action list keeps its rows, and the results
    // show the late ones when it closes.
    #update(found: SearchResults): void {
        if (this.#state !== 'open') return;
        const selectedId = this.#found.items[this.#view.selected]?.id ?? null;
        this.#found = found;
        if (this.#mode === 'actions') {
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
    #fitIcons(tiles: number): void {
        this.#icons.setColumns(tiles);
        const found = this.#source.setRowLimit(tiles);
        if (found === null) return;
        const item = this.#actionItem ?? this.#found.items[this.#view.selected];
        const last = this.#icons.droppedBy(item?.id ?? null, this.#found, found);
        this.#update(found);
        if (last !== null && this.#mode === 'results') this.#view.select(last);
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
    // #search() cancel it, so it runs only while the popup is open.
    #clicks(): RowClicks {
        return {
            run: (item, action) => {
                this.#run(item, action);
            },
            showActions: (item) => {
                this.#deferred.run('showing actions', () => {
                    const index = this.#found.items.indexOf(item);
                    if (!clickDropped(this.#mode, index)) this.#showActions(index);
                });
            },
            showResults: () => {
                this.#deferred.run('returning to the results', () => {
                    if (this.#mode === 'actions') this.#showResults();
                });
            },
            actionItem: () => this.#actionItem,
            runAction: (index) => {
                this.#runAction(index);
            },
            openSearch: (search) => {
                openSearch(search, () => {
                    this.close();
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
        this.#layout.resize();
        // In the action list, the row's label follows the pane.
        const item = this.#actionItem;
        const index = item?.actions.indexOf('toggle-preview') ?? -1;
        if (item !== null && index !== -1)
            this.#view.replace(index, this.#rows.action(item, 'toggle-preview', index));
        this.#view.keepSelectionInView();
    }

    #followSelection(): void {
        const item = this.#actionItem ?? this.#found.items[this.#view.selected] ?? null;
        this.#preview.follow(item, this.#view.selectedRow, this.searching);
    }

    #run(item: ResultItem, action: Exclude<ActionId, ForgetAction>): void {
        // NOTE: docs/architecture.md section 10.12: the popup stays open for these, with its
        // paste session.
        if (opensView(action)) activateInPopup(item, action);
        else if (action === 'remove-clip') this.#removeClip(item);
        else
            this.#session.run(item, action, () => {
                this.close();
            });
    }

    // The item below the removed one takes its place.
    #removeClip(item: ResultItem): void {
        const index = this.#found.items.findIndex((other) => other.id === item.id);
        if (this.#mode === 'actions') this.#showResults();
        activateInPopup(item, 'remove-clip');
        this.#choice.make();
        this.#view.select(Math.min(index, this.#view.count - 1));
    }

    #onKeyPress(keys: Clutter.KeyController): boolean {
        // Every key the popup takes passes here, so none acts while a word is composed.
        if (inputMethodsKey(this.#entry.actor.clutter_text)) return Clutter.EVENT_PROPAGATE;
        const symbol = pressedSymbol(keys);
        if (this.#mode === 'results' && this.#views.leaves(symbol, this.#entry.text)) {
            this.#views.enter(null);
            return Clutter.EVENT_STOP;
        }
        if (this.#mode === 'results' && this.#icons.onKey(symbol, this.#found))
            return Clutter.EVENT_STOP;
        const key = listKey(symbol);
        if (key === undefined) return Clutter.EVENT_PROPAGATE;
        this.#apply(onListKey(this.#mode, key, this.#view.selected, this.#view.count));
        return Clutter.EVENT_STOP;
    }

    #apply(outcome: KeyOutcome): void {
        switch (outcome.kind) {
            case 'move':
                this.#choice.make();
                this.#view.select(outcome.selected);
                break;
            case 'run':
                if (this.#mode === 'actions') this.#runKeyedRow(outcome.selected);
                else this.#activate(outcome.selected, ctrlHeld());
                break;
            case 'show-actions':
                this.#showActions(outcome.selected);
                break;
            case 'show-results':
                this.#showResults();
                break;
            case 'close':
                this.close();
                break;
            case 'toggle-preview':
                this.#togglePreview();
                break;
            case 'page':
                this.#icons.page(outcome.step, this.#mode === 'results' ? this.#found : null);
                break;
            case 'preferences':
                openPreferences(this, this.#preferences, outcome.keys);
                break;
            case 'none':
                break;
        }
    }
}
