import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { droppedSecondaryClick, type ListMode, onListKey } from './lib/action-list.js';
import { type ActionId, chosenAction } from './lib/actions.js';
import type { PopupEntry } from './entry.js';
import { ctrlHeld, listKey } from './keys.js';
import { makeFrame } from './popup-frame.js';
import { RowList } from './row-list.js';
import { contained, loggableId } from './lib/contain.js';
import { logLine } from './lib/log.js';
import type { PopupSize } from './lib/size.js';
import { type ProviderProgress, SETTLED, searching, showsNoResults } from './lib/search-status.js';
import { keepSelection, moveSelection, unchangedPrefix } from './lib/selection.js';
import type { PasteBack, PasteSession } from './paste-back.js';
import type { ResultItem, ResultSource, SearchResults } from './result.js';
import {
    descriptionLabels,
    descriptionOpacity,
    makeActionHeader,
    makeActionRow,
    makeResultRow,
} from './rows.js';
import { SignalTracker } from './signal-tracker.js';

type State = 'closed' | 'open' | 'closing';

// stylesheet.css bolds the result names under this class.
const HIGH_CONTRAST_CLASS = 'kompas-high-contrast';

/** The Kompas popup: an entry with a result list below it (docs/architecture.md section 5). */
export class Popup {
    readonly #source: ResultSource;
    readonly #paster: PasteBack;
    readonly #size: () => PopupSize;
    readonly #signals = new SignalTracker();
    readonly #openSignals = new SignalTracker();
    readonly #root: St.Widget;
    readonly #box: St.BoxLayout;
    readonly #entry: PopupEntry;
    readonly #scroll: St.ScrollView;
    readonly #list: St.BoxLayout;
    readonly #view: RowList;
    readonly #noResults: St.Label;
    #state: State = 'closed';
    // NOTE: docs/architecture.md section 4.4: the one lifecycle flag, because destroy() runs
    // from uiGroup's destroy at shell exit and again from disable().
    #destroyed = false;
    #grab: Clutter.Grab | null = null;
    #items: readonly ResultItem[] = [];
    #progress: ProviderProgress = SETTLED;
    // The result whose action list is shown, or null while the results are shown.
    #actionItem: ResultItem | null = null;
    #session: PasteSession | null = null;
    #deferred = 0;
    #opening = 0;

    /** `paster` runs paste back (section 7.2). */
    /** `size` returns the popup's size from its settings, read on each open (section 9.1). */
    constructor(source: ResultSource, paster: PasteBack, size: () => PopupSize) {
        this.#source = source;
        this.#paster = paster;
        this.#size = size;

        const frame = makeFrame();
        this.#root = frame.root;
        this.#box = frame.box;
        this.#entry = frame.entry;
        this.#list = frame.list;
        this.#scroll = frame.scroll;
        this.#view = new RowList(frame.list, frame.scroll);
        this.#noResults = frame.noResults;

        const keys = new Clutter.KeyController();
        // NOTE: js/ui/searchController.js (tag 51.2) captures keys on its entry so
        // ClutterText does not consume Up, Down and Enter first.
        this.#entry.actor.add_action_full('kompas-keys', Clutter.EventPhase.CAPTURE, keys);
        this.#signals.connect(keys, 'key-press', () => this.#onKeyPress(keys));
        this.#signals.connect(this.#entry.actor.clutter_text, 'text-changed', () => {
            this.#entry.syncClearIcon();
            this.#search();
        });
        // NOTE: js/ui/searchController.js (tag 51.2) empties its entry on this signal; St.Entry
        // emits it for a click on the clear icon (st-entry.c), and text-changed searches again.
        this.#signals.connect(this.#entry.actor, 'secondary-icon-clicked', () => {
            this.#entry.actor.set_text('');
        });
        this.#connectPointer();
        // NOTE: docs/architecture.md section 5.1: the closed popup stays in the chrome, hidden,
        // so the stage owns it until destroy(); off the stage, GJS's last sweep would destroy
        // the entry and run ShellEntry's destroy handler (js/ui/shellEntry.js, tag 51.2).
        Main.layoutManager.addTopChrome(this.#root);
        // NOTE: docs/architecture.md section 5.1: the shell destroys uiGroup when it exits, and
        // a destroy handler runs before Clutter destroys the children (clutter-actor.c, Mutter
        // 51.2), so the entry's menu is destroyed while the BoxPointer it reaches still exists.
        this.#signals.connect(Main.layoutManager.uiGroup, 'destroy', () => {
            this.destroy();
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
        return this.#items.map((item) => item.id);
    }

    /** True while a provider asked for the current query has not answered (section 8.1). */
    get searching(): boolean {
        return searching(this.#progress);
    }

    open(): void {
        if (this.#state !== 'closed') return;
        const monitor = Main.layoutManager.primaryMonitor;
        if (monitor === null) return;

        this.#state = 'open';
        const opening = ++this.#opening;
        // Any step below can run a handler that closes or reopens the popup, so
        // each one checks that this call still owns the open state.
        const current = (): boolean => this.#state === 'open' && this.#opening === opening;

        // NOTE: docs/architecture.md section 7.2, step 1: the focus window is stored and the
        // virtual keyboard created before the grab, so the seat has a keyboard while you type.
        this.#session = this.#paster.begin();
        this.#applyContrast();
        // addTopChrome put the root on top when Kompas started; chrome added since sits above it.
        Main.layoutManager.uiGroup.set_child_above_sibling(this.#root, null);
        this.#root.show();
        this.#resize();
        this.#place();
        // set_text('') emits text-changed, which searches, only when the text changes.
        if (this.#entry.text === '') this.#search();
        else this.#entry.actor.set_text('');
        if (!current()) return;

        // NOTE: docs/architecture.md section 5.5: POPUP keeps the toggle shortcut
        // allowed during the grab (js/ui/main.js and windowManager.js, tag 51.2).
        const grab = Main.pushModal(this.#root, { actionMode: Shell.ActionMode.POPUP });
        if (!current()) {
            Popup.#popIfHeld(grab);
            return;
        }
        this.#grab = grab;
        this.#entry.actor.grab_key_focus();
        if (!current()) return;

        this.#openSignals.connect(global.stage, 'notify::key-focus', () => {
            this.#onKeyFocusChanged();
        });
        this.#openSignals.connect(Main.layoutManager, 'monitors-changed', () => {
            this.#onMonitorsChanged();
        });
        // NOTE: js/ui/main.js (tag 51.2) reloads the theme on notify::high-contrast, so the
        // open popup follows a change too; extension stylesheets have no high-contrast variant
        // (_loadExtensionStylesheet in js/ui/extensionSystem.js), so the class marks it.
        this.#openSignals.connect(St.Settings.get(), 'notify::high-contrast', () => {
            this.#applyContrast();
        });
    }

    // NOTE: pushModal pops a grab itself when its actor is destroyed, and popModal
    // throws on a popped grab (js/ui/main.js, tag 51.2).
    static #popIfHeld(grab: Clutter.Grab): void {
        if (Main.modalActorFocusStack.some((record) => record.grab === grab)) Main.popModal(grab);
    }

    close(): void {
        if (this.#state !== 'open') return;
        this.#state = 'closing';
        this.#openSignals.disconnectAll();
        // NOTE: docs/architecture.md section 5.5: the entry menu's grab sits above Kompas's,
        // so the menu closes first and its popModal returns the focus to the entry.
        this.#entry.closeMenu();
        this.#cancelDeferred();
        this.#actionItem = null;

        const grab = this.#grab;
        this.#grab = null;
        if (grab !== null) Popup.#popIfHeld(grab);

        this.#root.hide();
        this.#source.stop();
        this.#paster.end(this.#takeSession());
        this.#state = 'closed';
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
        this.#signals.disconnectAll();
        this.#entry.destroy();
        Main.layoutManager.removeChrome(this.#root);
        this.#root.destroy();
        this.#items = [];
        this.#view.forget();
    }

    #place(): void {
        const monitor = Main.layoutManager.primaryMonitor;
        if (monitor === null) return;
        this.#root.set_position(monitor.x, monitor.y);
        this.#root.set_size(monitor.width, monitor.height);
        // NOTE: docs/architecture.md section 5.3: the entry's top edge sits at one sixth
        // of the monitor height and results grow downward. Our own design. A fixed
        // position, because St resets margins from the theme.
        this.#box.set_position(0, Math.floor(monitor.height / 6));
    }

    #resize(): void {
        const size = this.#size();
        this.#box.set_style(size.box);
        this.#scroll.set_style(size.list);
    }

    #applyContrast(): void {
        if (St.Settings.get().high_contrast) this.#box.add_style_class_name(HIGH_CONTRAST_CLASS);
        else this.#box.remove_style_class_name(HIGH_CONTRAST_CLASS);
        const opacity = descriptionOpacity();
        for (const label of descriptionLabels(this.#list)) label.opacity = opacity;
        this.#noResults.opacity = opacity;
    }

    #takeSession(): PasteSession | null {
        const session = this.#session;
        this.#session = null;
        return session;
    }

    // Typing in the action list returns to the results and searches as usual.
    #search(): void {
        this.#cancelDeferred();
        this.#actionItem = null;
        const { items, progress } = this.#source.search(this.#entry.text, (update) => {
            this.#update(update);
        });
        this.#progress = progress;
        this.#render(items);
        this.#view.scrollPosition = 0;
        this.#view.select(moveSelection(-1, 1, this.#view.count));
    }

    // NOTE: docs/architecture.md section 8.1: _updateSearchProgress in js/ui/search.js (tag
    // 51.2) shows "No results" once no provider is in progress; the action list hides it.
    #showStatus(): void {
        this.#noResults.visible =
            this.#mode === 'results' &&
            showsNoResults(this.#entry.text, this.#items.length, this.#progress);
    }

    // NOTE: docs/architecture.md section 8.1: late results keep the selected result and the
    // scroll position, so a row does not move away under the keyboard. The action list keeps
    // its rows, and the results show the late ones when it closes.
    #update({ items, progress }: SearchResults): void {
        if (this.#state !== 'open') return;
        this.#progress = progress;
        if (this.#mode === 'actions') {
            this.#items = items;
            return;
        }
        const selectedId = this.#items[this.#view.selected]?.id ?? null;
        const scrolled = this.#view.scrollPosition;
        this.#renderFrom(items, unchangedPrefix(this.#items, items));
        this.#view.scrollPosition = scrolled;
        this.#view.select(
            keepSelection(
                selectedId,
                items.map((item) => item.id),
            ),
        );
    }

    #render(items: readonly ResultItem[]): void {
        this.#view.clear();
        this.#renderFrom(items, 0);
    }

    #renderFrom(items: readonly ResultItem[], keep: number): void {
        this.#view.renderFrom(items, keep, (item, index) => this.#makeRow(item, index));
        this.#items = items;
        this.#showStatus();
    }

    // NOTE: docs/architecture.md section 7.1: the action list replaces the results in place,
    // under a header row for the result. No specification governs this: our own design.
    // The action item is set before the rows change, and with it the mode; the rows hold no key focus (section 4.4).
    #showActions(index: number): void {
        const item = this.#items[index];
        if (item === undefined) return;
        this.#actionItem = item;
        this.#view.showActions(
            this.#makeActionHeader(item),
            item.actions.map((action, row) => this.#makeActionRow(action, row)),
        );
        this.#showStatus();
        this.#view.select(moveSelection(-1, 1, this.#view.count));
    }

    #showResults(): void {
        const id = this.#actionItem?.id ?? null;
        this.#actionItem = null;
        this.#render(this.#items);
        this.#view.select(
            keepSelection(
                id,
                this.#items.map((item) => item.id),
            ),
        );
    }

    // NOTE: docs/architecture.md section 4.4: the widget that emitted `clicked` is destroyed when
    // the rows swap, so the swap runs from an idle callback. close() and #search() remove the
    // callback, so it runs only while the popup is open. Section 4.5: a throwing `run` is logged.
    #defer(label: string, run: () => void): void {
        this.#cancelDeferred();
        this.#deferred = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this.#deferred = 0;
            contained(label, run, undefined, (message) => {
                console.error(logLine(message));
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    #deferShowActions(item: ResultItem): void {
        this.#defer('showing actions', () => {
            const index = this.#items.indexOf(item);
            const dropped = droppedSecondaryClick(this.#mode, index);
            if (dropped !== null) console.log(logLine(`secondary click dropped: ${dropped}`));
            else this.#showActions(index);
        });
    }

    #deferShowResults(): void {
        this.#defer('returning to the results', () => {
            if (this.#mode === 'actions') this.#showResults();
        });
    }

    #cancelDeferred(): void {
        if (this.#deferred !== 0) GLib.source_remove(this.#deferred);
        this.#deferred = 0;
    }

    #makeRow(item: ResultItem, index: number): St.Button {
        const row = makeResultRow(item);
        // NOTE: js/ui/environment.js (tag 51.2) registers Clutter.Actor as destroyable,
        // so destroying a row on the next render disconnects its handler.
        this.#signals.connectToOwned(row, 'clicked', (_row, button) => {
            if (button === Clutter.BUTTON_SECONDARY) this.#deferShowActions(item);
            else this.#activate(index, ctrlHeld());
        });
        return row;
    }

    #makeActionHeader(item: ResultItem): St.Button {
        const rtl = this.#list.get_text_direction() === Clutter.TextDirection.RTL;
        const header = makeActionHeader(item, rtl);
        this.#signals.connectToOwned(header, 'clicked', () => {
            this.#deferShowResults();
        });
        return header;
    }

    #makeActionRow(action: ActionId, index: number): St.Button {
        const row = makeActionRow(action);
        this.#signals.connectToOwned(row, 'clicked', () => {
            this.#runAction(index);
        });
        return row;
    }

    #connectPointer(): void {
        this.#signals.connect(this.#root, 'button-press-event', (_actor, event) =>
            this.#onButtonPress(event),
        );
        this.#signals.connect(this.#list, 'motion-event', (_actor, event) => {
            this.#view.onPointerMotion(event);
            return Clutter.EVENT_PROPAGATE;
        });
    }

    #activate(index: number, ctrl: boolean): void {
        const item = this.#items[index];
        if (item === undefined) return;
        const action = chosenAction(item.actions, ctrl);
        if (action !== null) this.#run(item, action);
    }

    #runAction(index: number): void {
        const item = this.#actionItem;
        const action = item?.actions[index];
        if (item !== null && action !== undefined) this.#run(item, action);
    }

    #run(item: ResultItem, action: ActionId): void {
        // NOTE: docs/architecture.md section 7.2: taking the session keeps close() from
        // disposing the virtual keyboard a paste needs; end() disposes it when nothing pasted.
        const session = this.#takeSession();
        // NOTE: docs/architecture.md section 5.5: closing first lets the activated
        // window keep the focus that popModal would otherwise restore.
        this.close();
        const paster = this.#paster;
        let unused = session;
        // NOTE: docs/architecture.md section 4.7: a throwing activate() is logged here, so it
        // never reaches the shell's key or button handling; the popup is already closed.
        contained(
            `activating ${loggableId(item.id)}`,
            () => {
                item.activate(action, {
                    pasteBack(text: string): void {
                        const taken = unused;
                        unused = null;
                        paster.paste(taken, text);
                    },
                });
            },
            undefined,
            (message) => {
                console.error(logLine(message));
            },
        );
        // A session that pasted nothing sent no key, so its device goes at once.
        paster.end(unused);
        // NOTE: docs/architecture.md section 7.1: activateWindow in js/ui/main.js (tag 51.2)
        // hides the overview too; hide() returns at once when it is not shown.
        Main.overview.hide();
    }

    #onKeyPress(keys: Clutter.KeyController): boolean {
        const [, symbol] = keys.get_key();
        const key = listKey(symbol);
        if (key === undefined) return Clutter.EVENT_PROPAGATE;
        const outcome = onListKey(this.#mode, key, this.#view.selected, this.#view.count);
        switch (outcome.kind) {
            case 'move':
                this.#view.select(outcome.selected);
                break;
            case 'run':
                if (this.#mode === 'actions') this.#runAction(outcome.selected);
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
            case 'none':
                break;
        }
        return Clutter.EVENT_STOP;
    }

    #onButtonPress(event: Clutter.Event): boolean {
        const [x, y] = event.get_coords();
        const inside = this.#box
            .get_transformed_extents()
            .contains_point(new Graphene.Point({ x, y }));
        if (inside) return Clutter.EVENT_PROPAGATE;
        this.close();
        return Clutter.EVENT_STOP;
    }

    #onKeyFocusChanged(): void {
        const focus = global.stage.key_focus;
        if (this.#entry.menuHolds(focus)) return;
        if (focus === null || !this.#root.contains(focus)) this.close();
    }

    #onMonitorsChanged(): void {
        if (Main.layoutManager.primaryMonitor === null) this.close();
        else this.#place();
    }
}
