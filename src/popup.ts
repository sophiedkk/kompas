import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { contained } from './lib/contain.js';
import { error } from './lib/log.js';
import { searching } from './lib/search-status.js';
import type { PopupEntry } from './entry.js';
import { inputMethodsKey, pressedSymbol } from './keys.js';
import { chooseMonitor } from './monitor.js';
import type { PasteBack } from './paste-back.js';
import { PopupContent } from './popup-content.js';
import { makeFrame } from './popup-frame.js';
import { PopupLayout } from './popup-layout.js';
import { PopupView } from './popup-view.js';
import { PopupSession, popIfHeld } from './popup-session.js';
import { watchOpenPopup } from './popup-watch.js';
import { connectPopup, type PopupHooks } from './popup-wiring.js';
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
    readonly #views: PopupView;
    readonly #content: PopupContent;
    #state: State = 'closed';
    // NOTE: docs/architecture.md section 4.4: the one lifecycle flag, because destroy() runs
    // from uiGroup's destroy at shell exit and again from disable().
    #destroyed = false;
    #grab: Clutter.Grab | null = null;
    readonly #session: PopupSession;
    #opening = 0;

    /** `paster` runs paste back (section 7.2). */
    constructor(source: ViewSwitch, paster: PasteBack, hooks: PopupHooks) {
        this.#source = source;
        this.#session = new PopupSession(paster);

        const frame = makeFrame();
        this.#root = frame.root;
        this.#entry = frame.entry;
        this.#views = new PopupView(source, frame, {
            search: () => {
                this.#content.search(this.#entry.text);
            },
            // The status line takes room from the list.
            resized: () => {
                this.#layout.fitHeight();
            },
        });
        this.#content = new PopupContent({
            source,
            frame,
            signals: this.#signals,
            views: this.#views,
            hooks: {
                run: (item, action) => {
                    this.#session.run(item, action, () => {
                        this.close();
                    });
                },
                close: () => {
                    this.close();
                },
                isOpen: () => this.isOpen,
                preferences: hooks.preferences,
                resized: () => {
                    this.#layout.resize();
                },
            },
        });
        this.#layout = new PopupLayout(
            frame,
            this.#content.preview,
            hooks.size,
            (narrow, tiles) => {
                this.#content.fit(narrow, tiles);
            },
        );

        connectPopup(this.#signals, frame, {
            key: (keys) => this.#onKeyPress(keys),
            textChanged: () => {
                // close() empties the entry of a view, which searches nothing.
                if (this.#state !== 'closing') this.#content.search(this.#entry.text);
            },
            pressedOutside: () => {
                this.close();
            },
            motion: (event) => {
                this.#content.hover(event);
            },
            shellExits: () => {
                this.destroy();
            },
        });
    }

    get isOpen(): boolean {
        return this.#state === 'open';
    }

    get resultIds(): readonly string[] {
        return this.#content.found.items.map((item) => item.id);
    }

    /** True while a provider asked for the current query has not answered (section 8.1). */
    get searching(): boolean {
        return searching(this.#content.found.progress);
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
        this.#views.speak(this.#content.found);

        watchOpenPopup(this.#openSignals, {
            root: this.#root,
            entry: this.#entry,
            layout: this.#layout,
            view: this.#content,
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
        this.#content.leaveActions();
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
                this.#content.cancelDeferred();
            },
            () => {
                this.#content.closePreview();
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

    // With the rows of a view goes what was typed in it (section 10.12).
    #forgetView(): void {
        this.#content.forget();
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
        this.#content.destroy();
        this.#signals.disconnectAll();
        this.#views.destroy();
        this.#entry.destroy();
        Main.layoutManager.removeChrome(this.#root);
        this.#root.destroy();
    }

    #onKeyPress(keys: Clutter.KeyController): boolean {
        // Every key the popup takes passes here, so none acts while a word is composed.
        if (inputMethodsKey(this.#entry.actor.clutter_text)) return Clutter.EVENT_PROPAGATE;
        const symbol = pressedSymbol(keys);
        const inResults = this.#content.mode === 'results';
        if (inResults && this.#views.leaves(symbol, this.#entry.text)) {
            this.#views.enter(null);
            return Clutter.EVENT_STOP;
        }
        return this.#content.key(symbol) ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
    }
}
