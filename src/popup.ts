import Clutter from 'gi://Clutter';
import type Gio from 'gi://Gio';
import type GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Shell from 'gi://Shell';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { contained, loggableId } from './lib/contain.js';
import { logLine } from './lib/log.js';
import { popupScaleStyle } from './lib/settings.js';
import { keepSelection, moveSelection } from './lib/selection.js';

/** How a result is activated: Enter or a click, or the same with Ctrl held. */
export type ActivationMode = 'default' | 'new-window';

/** What a result stands for; each kind has its own symbolic icon on the row. */
export type ResultKind = 'app' | 'window' | 'provider';

export interface ResultItem {
    readonly id: string;
    readonly kind: ResultKind;
    readonly name: string;
    /** The second line of the row, or null for a one-line row. */
    readonly description: string | null;
    readonly gicon: Gio.Icon | null;
    activate(mode: ActivationMode): void;
}

// NOTE: both names ship in adwaita-icon-theme 51.0, the theme the shell falls back to.
function kindIconName(kind: ResultKind): string {
    switch (kind) {
        case 'app':
            return 'window-new-symbolic';
        case 'window':
            return 'focus-windows-symbolic';
        case 'provider':
            return 'system-search-symbolic';
    }
}

export interface ResultSource {
    /**
     * Returns the results known now for `query`. Results that arrive later reach `update`
     * as the full new list, until the next search or `stop()`.
     */
    search(query: string, update: (items: readonly ResultItem[]) => void): readonly ResultItem[];
    /** The popup closed: drop pending work. */
    stop(): void;
}

type State = 'closed' | 'open' | 'closing';

// 70% of full opacity; no specification governs this: our own design.
const DESCRIPTION_OPACITY = 178;

// TODO(#26): @girs types get_current_event as non-null, but it returns NULL when no event
// is being handled (clutter-event.c, Mutter 51.2).
function currentEvent(): Clutter.Event | null {
    return Clutter.get_current_event();
}

// NOTE: AppIcon.activate in js/ui/appDisplay.js (tag 51.2) reads Ctrl from the current
// event the same way, for a key press and a click alike.
function activationMode(): ActivationMode {
    const event = currentEvent();
    const ctrl = event !== null && (event.get_state() & Clutter.ModifierType.CONTROL_MASK) !== 0;
    return ctrl ? 'new-window' : 'default';
}

const ENTER_KEYS: readonly number[] = [
    Clutter.KEY_Return,
    Clutter.KEY_KP_Enter,
    Clutter.KEY_ISO_Enter,
];

// NOTE: docs/architecture.md section 4.3: connectObject and disconnectObject work per
// emitter (js/misc/signalTracker.js, tag 51.2), so the tracker keeps its emitters.
class SignalTracker {
    readonly #emitters = new Set<GObject.Object>();

    connect<E extends GObject.Object, K extends keyof E['$signals'] & string>(
        emitter: E,
        signal: K,
        handler: GObject.SignalCallback<E, E['$signals'][K]>,
    ): void {
        emitter.connectObject(signal, handler, this);
        this.#emitters.add(emitter);
    }

    /** Connects to an actor the caller destroys; the shell disconnects it on destroy. */
    connectToOwned<E extends Clutter.Actor, K extends keyof E['$signals'] & string>(
        emitter: E,
        signal: K,
        handler: GObject.SignalCallback<E, E['$signals'][K]>,
    ): void {
        emitter.connectObject(signal, handler, this);
    }

    disconnectAll(): void {
        for (const emitter of this.#emitters) emitter.disconnectObject(this);
        this.#emitters.clear();
    }
}

/** The Kompas popup: an entry with a result list below it (docs/architecture.md section 5). */
export class Popup {
    readonly #source: ResultSource;
    readonly #scale: () => number;
    readonly #signals = new SignalTracker();
    readonly #openSignals = new SignalTracker();
    readonly #root: St.Widget;
    readonly #box: St.BoxLayout;
    readonly #entry: St.Entry;
    readonly #scroll: St.ScrollView;
    readonly #list: St.BoxLayout;
    #state: State = 'closed';
    #grab: Clutter.Grab | null = null;
    #items: readonly ResultItem[] = [];
    #rows: St.Button[] = [];
    #selected = -1;
    #opening = 0;

    /** `scale` returns the popup size, read each time the popup opens (section 5.2). */
    constructor(source: ResultSource, scale: () => number) {
        this.#source = source;
        this.#scale = scale;

        // NOTE: docs/architecture.md section 5.5: a reactive root over the whole
        // monitor catches the click outside, as js/ui/modalDialog.js does (tag 51.2).
        this.#root = new St.Widget({
            name: 'kompas-popup',
            reactive: true,
            layout_manager: new Clutter.BinLayout(),
        });
        this.#box = new St.BoxLayout({
            name: 'kompas-box',
            style_class: 'popup-menu-content kompas-box',
            orientation: Clutter.Orientation.VERTICAL,
            // NOTE: Clutter.BinLayout reads a child's alignment only when it expands, and
            // starts a child with a fixed position there (clutter-bin-layout.c, Mutter 51.2).
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.START,
        });
        this.#entry = new St.Entry({
            name: 'kompas-entry',
            // NOTE: the shell's search-entry class is always dark (%system_entry in
            // gnome-shell-sass/_drawing.scss, tag 51.2); a plain StEntry follows the style.
            style_class: 'kompas-entry',
            hint_text: _('Type to search'),
            can_focus: true,
            x_expand: true,
        });
        this.#list = new St.BoxLayout({
            name: 'kompas-results-list',
            style_class: 'kompas-results-list',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this.#scroll = new St.ScrollView({
            name: 'kompas-results',
            style_class: 'kompas-results',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
            visible: false,
            child: this.#list,
        });
        this.#box.add_child(this.#entry);
        this.#box.add_child(this.#scroll);
        this.#root.add_child(this.#box);

        const keys = new Clutter.KeyController();
        // NOTE: js/ui/searchController.js (tag 51.2) captures keys on its entry so
        // ClutterText does not consume Up, Down and Enter first.
        this.#entry.add_action_full('kompas-keys', Clutter.EventPhase.CAPTURE, keys);
        this.#signals.connect(keys, 'key-press', () => this.#onKeyPress(keys));
        this.#signals.connect(this.#entry.clutter_text, 'text-changed', () => {
            this.#search();
        });
        this.#signals.connect(this.#root, 'button-press-event', (_actor, event) =>
            this.#onButtonPress(event),
        );
    }

    get isOpen(): boolean {
        return this.#state === 'open';
    }

    get resultIds(): readonly string[] {
        return this.#items.map((item) => item.id);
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

        this.#box.style = popupScaleStyle(this.#scale());
        Main.layoutManager.addTopChrome(this.#root);
        this.#place();
        // set_text('') emits text-changed, which searches, only when the text changes.
        if (this.#entry.get_text() === '') this.#search();
        else this.#entry.set_text('');
        if (!current()) return;

        // NOTE: docs/architecture.md section 5.5: POPUP keeps the toggle shortcut
        // allowed during the grab (js/ui/main.js and windowManager.js, tag 51.2).
        const grab = Main.pushModal(this.#root, { actionMode: Shell.ActionMode.POPUP });
        if (!current()) {
            Popup.#popIfHeld(grab);
            return;
        }
        this.#grab = grab;
        this.#entry.grab_key_focus();
        if (!current()) return;

        this.#openSignals.connect(global.stage, 'notify::key-focus', () => {
            this.#onKeyFocusChanged();
        });
        this.#openSignals.connect(Main.layoutManager, 'monitors-changed', () => {
            this.#onMonitorsChanged();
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

        const grab = this.#grab;
        this.#grab = null;
        if (grab !== null) Popup.#popIfHeld(grab);

        Main.layoutManager.removeChrome(this.#root);
        this.#source.stop();
        this.#state = 'closed';
    }

    toggle(): void {
        if (this.#state === 'open') this.close();
        else this.open();
    }

    setQuery(text: string): void {
        this.#entry.set_text(text);
    }

    destroy(): void {
        this.close();
        this.#signals.disconnectAll();
        this.#root.destroy();
        this.#items = [];
        this.#rows = [];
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

    #search(): void {
        const items = this.#source.search(this.#entry.get_text(), (update) => {
            this.#update(update);
        });
        this.#render(items);
        this.#scroll.vadjustment.value = 0;
        this.#select(moveSelection(-1, 1, this.#rows.length));
    }

    // NOTE: docs/architecture.md section 8.1: late results keep the selected result and the
    // scroll position, so a row does not move away under the keyboard.
    #update(items: readonly ResultItem[]): void {
        if (this.#state !== 'open') return;
        const selectedId = this.#items[this.#selected]?.id ?? null;
        const scrolled = this.#scroll.vadjustment.value;
        this.#render(items);
        this.#scroll.vadjustment.value = scrolled;
        this.#select(
            keepSelection(
                selectedId,
                items.map((item) => item.id),
            ),
        );
    }

    #render(items: readonly ResultItem[]): void {
        this.#list.destroy_all_children();
        this.#items = items;
        this.#rows = items.map((item, index) => this.#makeRow(item, index));
        for (const row of this.#rows) this.#list.add_child(row);
        this.#scroll.visible = this.#rows.length > 0;
        this.#selected = -1;
    }

    #makeRow(item: ResultItem, index: number): St.Button {
        const content = new St.BoxLayout({
            name: 'kompas-row-content',
            style_class: 'kompas-row-content',
            x_expand: true,
        });
        content.add_child(
            new St.Icon({
                icon_name: kindIconName(item.kind),
                name: 'kompas-row-kind',
                style_class: 'kompas-row-kind',
                y_align: Clutter.ActorAlign.CENTER,
            }),
        );
        content.add_child(
            new St.Icon({
                gicon: item.gicon,
                fallback_icon_name: 'application-x-executable',
                name: 'kompas-row-icon',
                style_class: 'kompas-row-icon',
                y_align: Clutter.ActorAlign.CENTER,
            }),
        );
        const text = new St.BoxLayout({
            name: 'kompas-row-text',
            style_class: 'kompas-row-text',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        // NOTE: an St.Label ellipsizes at the end and does not wrap (st-label.c, tag 51.2),
        // so each line stays one line.
        text.add_child(
            new St.Label({
                text: item.name,
                name: 'kompas-row-name',
                style_class: 'kompas-row-name',
            }),
        );
        if (item.description !== null && item.description !== '') {
            text.add_child(
                new St.Label({
                    text: item.description,
                    name: 'kompas-row-description',
                    style_class: 'kompas-row-description',
                    // NOTE: St CSS has no opacity property (st-theme-node.c, tag 51.2), and a
                    // fixed colour would ignore the theme, so the line is dimmed here.
                    opacity: DESCRIPTION_OPACITY,
                }),
            );
        }
        content.add_child(text);
        const row = new St.Button({
            name: 'kompas-row',
            style_class: 'popup-menu-item kompas-row',
            can_focus: false,
            track_hover: false,
            x_expand: true,
            child: content,
        });
        // NOTE: js/ui/environment.js (tag 51.2) registers Clutter.Actor as destroyable,
        // so destroying a row on the next render disconnects its handler.
        this.#signals.connectToOwned(row, 'clicked', () => {
            this.#activate(index, activationMode());
        });
        return row;
    }

    #select(index: number): void {
        this.#rows[this.#selected]?.remove_style_pseudo_class('selected');
        this.#selected = index;
        const row = this.#rows[index];
        if (row === undefined) return;
        row.add_style_pseudo_class('selected');
        this.#scrollTo(row);
    }

    #scrollTo(row: St.Button): void {
        const adjustment = this.#scroll.vadjustment;
        const box = row.get_allocation_box();
        const top = adjustment.value;
        const page = adjustment.page_size;
        if (box.y1 < top) adjustment.value = box.y1;
        else if (box.y2 > top + page) adjustment.value = box.y2 - page;
    }

    #activate(index: number, mode: ActivationMode): void {
        const item = this.#items[index];
        if (item === undefined) return;
        // NOTE: docs/architecture.md section 5.5: closing first lets the activated
        // window keep the focus that popModal would otherwise restore.
        this.close();
        // NOTE: docs/architecture.md section 4.7: a throwing activate() is logged here, so it
        // never reaches the shell's key or button handling; the popup is already closed.
        contained(
            `activating ${loggableId(item.id)}`,
            () => {
                item.activate(mode);
            },
            undefined,
            (message) => {
                console.error(logLine(message));
            },
        );
        // NOTE: docs/architecture.md section 7.1: activateWindow in js/ui/main.js (tag 51.2)
        // hides the overview too; hide() returns at once when it is not shown.
        Main.overview.hide();
    }

    #onKeyPress(keys: Clutter.KeyController): boolean {
        const [, symbol] = keys.get_key();
        if (symbol === Clutter.KEY_Escape) {
            this.close();
            return Clutter.EVENT_STOP;
        }
        if (symbol === Clutter.KEY_Up || symbol === Clutter.KEY_Down) {
            const step = symbol === Clutter.KEY_Up ? -1 : 1;
            this.#select(moveSelection(this.#selected, step, this.#rows.length));
            return Clutter.EVENT_STOP;
        }
        if (ENTER_KEYS.includes(symbol)) {
            this.#activate(this.#selected, activationMode());
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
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
        if (focus === null || !this.#root.contains(focus)) this.close();
    }

    #onMonitorsChanged(): void {
        if (Main.layoutManager.primaryMonitor === null) this.close();
        else this.#place();
    }
}
