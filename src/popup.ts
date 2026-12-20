/* eslint-disable max-lines -- TODO(#103): row building moves to src/rows.ts */
import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import type GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Shell from 'gi://Shell';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    droppedSecondaryClick,
    type ListKey,
    type ListMode,
    onListKey,
} from './lib/action-list.js';
import { type ActionId, chosenAction } from './lib/actions.js';
import { PopupEntry } from './entry.js';
import { contained, loggableId } from './lib/contain.js';
import { logLine } from './lib/log.js';
import type { PopupSize } from './lib/size.js';
import { type ProviderProgress, SETTLED, searching, showsNoResults } from './lib/search-status.js';
import { splitRanges, type TextRange } from './lib/match.js';
import {
    groupHeaders,
    keepSelection,
    moveSelection,
    type ResultGroup,
    unchangedPrefix,
} from './lib/selection.js';
import type { PasteBack, PasteSession } from './paste-back.js';

/** What an action may ask of the popup while it runs. */
export interface ActionContext {
    /** Pastes `text` into the window that had the focus before the popup opened (section 7.2). */
    pasteBack(text: string): void;
}

/** What a result stands for; only a window row carries a kind icon (section 5.2). */
export type ResultKind = 'app' | 'window' | 'provider';

export interface ResultItem {
    readonly id: string;
    readonly kind: ResultKind;
    readonly name: string;
    /** The parts of `name` the query matched, shown in bold (docs/architecture.md section 5.2). */
    readonly highlights: readonly TextRange[];
    /** The second line of the row, or null for a one-line row. */
    readonly description: string | null;
    readonly gicon: Gio.Icon | null;
    /** The provider group the result belongs to, or null for an app or a window. */
    readonly group: ProviderGroup | null;
    /** The actions the result offers, the default first (docs/architecture.md section 7.1). */
    readonly actions: readonly ActionId[];
    activate(action: ActionId, context: ActionContext): void;
}

// NOTE: focus-windows-symbolic ships in adwaita-icon-theme 51.0, the theme the shell falls back
// to. Apps and provider results show none, as in the overview (docs/architecture.md section 5.2).
function kindIconName(kind: ResultKind): string | null {
    switch (kind) {
        case 'window':
            return 'focus-windows-symbolic';
        case 'app':
        case 'provider':
            return null;
    }
}

/** The results listed for a query, and how far the search providers are with it. */
export interface SearchResults {
    readonly items: readonly ResultItem[];
    readonly progress: ProviderProgress;
}

export interface ResultSource {
    /**
     * Returns the results known now for `query`. Results and provider progress that change
     * later reach `update` as the full new list, until the next search or `stop()`.
     */
    search(query: string, update: (results: SearchResults) => void): SearchResults;
    /** The popup closed: drop pending work. */
    stop(): void;
}

type State = 'closed' | 'open' | 'closing';

// 70% of full opacity; no specification governs this: our own design.
const DESCRIPTION_OPACITY = 178;
const FULL_OPACITY = 255;
// stylesheet.css bolds the result names under this class.
const HIGH_CONTRAST_CLASS = 'kompas-high-contrast';
const DESCRIPTION_NAME = 'kompas-row-description';

// NOTE: StSettings:high-contrast follows org.gnome.desktop.a11y.interface high-contrast
// (st-settings.c, tag 51.2). In high contrast the shell shows descriptions in the full
// foreground colour (.list-search-result-description in _search-results.scss, tag 51.2).
function descriptionOpacity(): number {
    return St.Settings.get().high_contrast ? FULL_OPACITY : DESCRIPTION_OPACITY;
}

function descriptionLabels(actor: Clutter.Actor): Clutter.Actor[] {
    const own = actor.name === DESCRIPTION_NAME ? [actor] : [];
    return [...own, ...actor.get_children().flatMap(descriptionLabels)];
}

// TODO(#26): @girs types get_current_event as non-null, but it returns NULL when no event
// is being handled (clutter-event.c, Mutter 51.2).
function currentEvent(): Clutter.Event | null {
    return Clutter.get_current_event();
}

// NOTE: AppIcon.activate in js/ui/appDisplay.js (tag 51.2) reads Ctrl from the current
// event the same way, for a key press and a click alike.
function held(modifier: Clutter.ModifierType): boolean {
    const event = currentEvent();
    return event !== null && (event.get_state() & modifier) !== 0;
}

function ctrlHeld(): boolean {
    return held(Clutter.ModifierType.CONTROL_MASK);
}

// NOTE: docs/architecture.md section 5.6: a hover selects once the pointer is more than this
// far from where it was at the last keyboard or list change. Our own design.
const HOVER_SLOP_PX = 2;

const LIST_KEYS = new Map<number, ListKey>([
    [Clutter.KEY_Up, 'up'],
    [Clutter.KEY_Down, 'down'],
    [Clutter.KEY_Return, 'enter'],
    [Clutter.KEY_KP_Enter, 'enter'],
    [Clutter.KEY_ISO_Enter, 'enter'],
    [Clutter.KEY_Tab, 'tab'],
    [Clutter.KEY_KP_Tab, 'tab'],
    [Clutter.KEY_ISO_Left_Tab, 'tab'],
    [Clutter.KEY_Menu, 'menu'],
    [Clutter.KEY_Escape, 'escape'],
]);

// NOTE: the HIG maps a context menu to Menu and Shift+F10
// (https://developer.gnome.org/hig/guidelines/keyboard.html); F10 alone passes through.
function listKey(symbol: number): ListKey | undefined {
    if (symbol === Clutter.KEY_F10) {
        return held(Clutter.ModifierType.SHIFT_MASK) ? 'menu' : undefined;
    }
    return LIST_KEYS.get(symbol);
}

// NOTE: Highlighter.highlight in js/misc/util.js (tag 51.2) escapes each piece with
// GLib.markup_escape_text and wraps a match in <b>, so a name with < or & shows as written.
function nameMarkup(name: string, highlights: readonly TextRange[]): string {
    return splitRanges(name, highlights)
        .map((piece) => {
            const escaped = GLib.markup_escape_text(piece.text, -1);
            return piece.matched ? `<b>${escaped}</b>` : escaped;
        })
        .join('');
}

// NOTE: clutter_text_set_markup (clutter-text.c, Mutter 51.2) stores the parsed text, so the
// label's text stays the plain name; a row without a match keeps plain text.
function nameLabel(item: ResultItem): St.Label {
    const label = new St.Label({
        text: item.name,
        name: 'kompas-row-name',
        style_class: 'kompas-row-name',
    });
    if (item.highlights.length > 0)
        label.clutter_text.set_markup(nameMarkup(item.name, item.highlights));
    return label;
}

function descriptionLabel(description: string | null): St.Label | null {
    if (description === null || description === '') return null;
    return new St.Label({
        text: description,
        name: DESCRIPTION_NAME,
        style_class: 'kompas-row-description',
        // NOTE: St CSS has no opacity property (st-theme-node.c, tag 51.2), and a
        // fixed colour would ignore the theme, so the line is dimmed here.
        opacity: descriptionOpacity(),
    });
}

/** A provider group as the popup shows it: its app's icon beside its name. */
export interface ProviderGroup extends ResultGroup {
    readonly gicon: Gio.Icon | null;
}

// NOTE: docs/architecture.md section 5.2: ProviderInfo in js/ui/search.js (tag 51.2) shows a
// provider's app icon and appInfo.get_name(), with that name as its accessible name. ATK_ROLE_HEADING
// is "a heading for content which follows it" (atk/atkobject.h, at-spi2-core 2.62.2).
function makeHeader(group: ProviderGroup, index: number): St.BoxLayout {
    const header = new St.BoxLayout({
        name: 'kompas-group-header',
        style_class: 'kompas-group-header',
        accessible_role: Atk.Role.HEADING,
        accessible_name: group.name,
        x_expand: true,
    });
    // The space above a group sets it apart from the one above, so the list's first group has none.
    if (index > 0) header.add_style_class_name('kompas-group-after');
    header.add_child(
        new St.Icon({
            name: 'kompas-group-icon',
            style_class: 'kompas-group-icon',
            gicon: group.gicon,
            visible: group.gicon !== null,
            y_align: Clutter.ActorAlign.CENTER,
        }),
    );
    header.add_child(
        new St.Label({
            name: 'kompas-group-name',
            style_class: 'kompas-group-name',
            text: group.name,
            y_align: Clutter.ActorAlign.CENTER,
        }),
    );
    return header;
}

// NOTE: docs/architecture.md section 8.1: the overview's status text sits outside its result
// list (SearchResultsView in js/ui/search.js, tag 51.2); this one is no row, so the keys skip
// it. StLabel's accessible takes its text as its name (st-label.c, same tag).
function noResultsLabel(): St.Label {
    return new St.Label({
        text: _('No results'),
        name: 'kompas-no-results',
        style_class: 'kompas-no-results',
        x_align: Clutter.ActorAlign.CENTER,
        opacity: DESCRIPTION_OPACITY,
        visible: false,
    });
}

/** A row's content and the labels a screen reader names the row by. */
interface RowContent {
    readonly content: St.BoxLayout;
    readonly kind: St.Icon;
    readonly name: St.Label;
    readonly description: St.Label | null;
}

// NOTE: ListSearchResult in js/ui/search.js (tag 51.2) names a row by its title label and
// links its second line with DESCRIBED_BY, so a screen reader reads both.
function labelRow(row: St.Widget, name: St.Label, description: St.Label | null): void {
    row.label_actor = name;
    if (description === null) return;
    row.get_accessible().add_relationship(
        Atk.RelationType.DESCRIBED_BY,
        description.get_accessible(),
    );
}

// A row named by something else, such as the action list's back button, keeps its text as
// its description, so a screen reader still reads what the row shows.
function describeRow(row: St.Widget, labels: readonly (St.Label | null)[]): void {
    for (const label of labels) {
        if (label === null) continue;
        row.get_accessible().add_relationship(
            Atk.RelationType.DESCRIBED_BY,
            label.get_accessible(),
        );
    }
}

function actionLabel(action: ActionId): string {
    switch (action) {
        case 'open':
            return _('Open');
        case 'new-window':
            return _('New Window');
        case 'quit':
            return _('Quit');
        case 'switch':
            return _('Switch');
        case 'close':
            return _('Close');
        case 'show-in-files':
            return _('Show in Files');
        case 'copy-path':
            return _('Copy Path');
        case 'paste':
            return _('Paste');
        case 'copy':
            return _('Copy');
    }
}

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
    readonly #paster: PasteBack;
    readonly #size: () => PopupSize;
    readonly #signals = new SignalTracker();
    readonly #openSignals = new SignalTracker();
    readonly #root: St.Widget;
    readonly #box: St.BoxLayout;
    readonly #entry: PopupEntry;
    readonly #scroll: St.ScrollView;
    readonly #list: St.BoxLayout;
    readonly #noResults: St.Label;
    #state: State = 'closed';
    // Where the pointer was when something other than the pointer last selected a row.
    #anchor: [number, number] = [Number.NaN, Number.NaN];
    #destroyed = false;
    #grab: Clutter.Grab | null = null;
    #items: readonly ResultItem[] = [];
    #progress: ProviderProgress = SETTLED;
    // The selectable rows the list shows: one per result, or one per action of #actionItem.
    #rows: St.Button[] = [];
    // The group header right above each result row, or null; headers are never in #rows.
    #headers: (St.BoxLayout | null)[] = [];
    #selected = -1;
    #mode: ListMode = 'results';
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

        // NOTE: docs/architecture.md section 5.5: a reactive root over the whole
        // monitor catches the click outside, as js/ui/modalDialog.js does (tag 51.2).
        this.#root = new St.Widget({
            name: 'kompas-popup',
            reactive: true,
            visible: false,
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
        this.#entry = new PopupEntry(_('Type to search'));
        // NOTE: docs/architecture.md section 5.6: an event reaches only reactive actors on its
        // way (clutter_actor_collect_event_actors, clutter-actor.c, Mutter 51.2), and the list
        // reads the pointer's motion over its rows.
        this.#list = new St.BoxLayout({
            name: 'kompas-results-list',
            style_class: 'kompas-results-list',
            orientation: Clutter.Orientation.VERTICAL,
            reactive: true,
            x_expand: true,
        });
        // NOTE: docs/architecture.md section 5.2: without the overlay, st_scroll_view_allocate
        // (st-scroll-view.c, tag 51.2) narrows the list by the bar, so the bar never covers a row.
        this.#scroll = new St.ScrollView({
            name: 'kompas-results',
            style_class: 'kompas-results',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: false,
            x_expand: true,
            visible: false,
            child: this.#list,
        });
        this.#noResults = noResultsLabel();
        this.#box.add_child(this.#entry.actor);
        this.#box.add_child(this.#scroll);
        this.#box.add_child(this.#noResults);
        this.#root.add_child(this.#box);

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
        this.#mode = 'results';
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
        this.#rows = [];
        this.#headers = [];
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
        this.#mode = 'results';
        this.#actionItem = null;
        const { items, progress } = this.#source.search(this.#entry.text, (update) => {
            this.#update(update);
        });
        this.#progress = progress;
        this.#render(items);
        this.#scroll.vadjustment.value = 0;
        this.#select(moveSelection(-1, 1, this.#rows.length));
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
        const selectedId = this.#items[this.#selected]?.id ?? null;
        const scrolled = this.#scroll.vadjustment.value;
        this.#renderFrom(items, unchangedPrefix(this.#items, items));
        this.#scroll.vadjustment.value = scrolled;
        this.#select(
            keepSelection(
                selectedId,
                items.map((item) => item.id),
            ),
        );
    }

    #render(items: readonly ResultItem[]): void {
        this.#clearList();
        this.#renderFrom(items, 0);
    }

    #clearList(): void {
        this.#list.destroy_all_children();
        this.#rows = [];
        this.#headers = [];
    }

    // Rows before `keep` show the same items at the same place, so they stay: a click that is
    // under way on one of them is not lost when late results arrive (section 8.1). A header
    // depends on its row and the row before it, so the headers before `keep` stay too.
    #renderFrom(items: readonly ResultItem[], keep: number): void {
        this.#rows[this.#selected]?.remove_style_pseudo_class('selected');
        for (const row of this.#rows.slice(keep)) row.destroy();
        for (const header of this.#headers.slice(keep)) header?.destroy();
        const names = groupHeaders(items.map((item) => item.group));
        const added = items.slice(keep).map((item, offset) => this.#makeRow(item, keep + offset));
        const headers = items.slice(keep).map((item, offset) => {
            const index = keep + offset;
            return (names[index] ?? null) === null || item.group === null
                ? null
                : makeHeader(item.group, index);
        });
        added.forEach((row, offset) => {
            const header = headers[offset] ?? null;
            if (header) this.#list.add_child(header);
            this.#list.add_child(row);
        });
        this.#items = items;
        this.#rows = [...this.#rows.slice(0, keep), ...added];
        this.#headers = [...this.#headers.slice(0, keep), ...headers];
        this.#scroll.visible = this.#rows.length > 0;
        this.#selected = -1;
        this.#showStatus();
    }

    // NOTE: docs/architecture.md section 7.1: the action list replaces the results in place,
    // under a header row for the result. No specification governs this: our own design.
    // The mode is set before the rows change; the rows hold no key focus (section 4.4).
    #showActions(index: number): void {
        const item = this.#items[index];
        if (item === undefined) return;
        this.#mode = 'actions';
        this.#actionItem = item;
        this.#clearList();
        this.#list.add_child(this.#makeActionHeader(item));
        this.#rows = item.actions.map((action, row) => this.#makeActionRow(action, row));
        for (const row of this.#rows) this.#list.add_child(row);
        this.#scroll.visible = true;
        this.#showStatus();
        this.#scroll.vadjustment.value = 0;
        this.#selected = -1;
        this.#select(moveSelection(-1, 1, this.#rows.length));
    }

    // NOTE: docs/architecture.md section 7.1: the header is the back button, its arrow in the
    // kind column so the text keeps its place. libadwaita 1.10 draws back as go-previous-symbolic,
    // a left arrow in adwaita-icon-theme 51.0; right to left, back points right (go-next).
    #makeActionHeader(item: ResultItem): St.Button {
        const { content, kind, name, description } = this.#rowContent(item);
        const header = new St.Button({
            name: 'kompas-action-header',
            style_class: 'popup-menu-item kompas-row kompas-action-header',
            can_focus: false,
            track_hover: false,
            x_expand: true,
            accessible_name: _('Back'),
            child: content,
        });
        const rtl = this.#list.get_text_direction() === Clutter.TextDirection.RTL;
        kind.icon_name = rtl ? 'go-next-symbolic' : 'go-previous-symbolic';
        describeRow(header, [name, description]);
        this.#signals.connectToOwned(header, 'clicked', () => {
            this.#deferShowResults();
        });
        return header;
    }

    #showResults(): void {
        const id = this.#actionItem?.id ?? null;
        this.#mode = 'results';
        this.#actionItem = null;
        this.#render(this.#items);
        this.#select(
            keepSelection(
                id,
                this.#items.map((item) => item.id),
            ),
        );
    }

    // NOTE: docs/architecture.md section 4.4: a secondary click swaps the rows from an idle
    // callback, so the row that emitted `clicked` is not destroyed inside its own handler.
    // close() and #search() remove the callback, so it runs only while the popup is open.
    #deferShowActions(item: ResultItem): void {
        this.#cancelDeferred();
        this.#deferred = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this.#deferred = 0;
            const index = this.#items.indexOf(item);
            const dropped = droppedSecondaryClick(this.#mode, index);
            if (dropped !== null) console.log(logLine(`secondary click dropped: ${dropped}`));
            else
                contained(
                    'showing actions',
                    () => {
                        this.#showActions(index);
                    },
                    undefined,
                    (message) => {
                        console.error(logLine(message));
                    },
                );
            return GLib.SOURCE_REMOVE;
        });
    }

    // NOTE: docs/architecture.md section 4.4: the header that emitted `clicked` is destroyed
    // when the results return, so they return from an idle callback, as #deferShowActions does.
    #deferShowResults(): void {
        this.#cancelDeferred();
        this.#deferred = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this.#deferred = 0;
            if (this.#mode === 'actions')
                contained(
                    'returning to the results',
                    () => {
                        this.#showResults();
                    },
                    undefined,
                    (message) => {
                        console.error(logLine(message));
                    },
                );
            return GLib.SOURCE_REMOVE;
        });
    }

    #cancelDeferred(): void {
        if (this.#deferred !== 0) GLib.source_remove(this.#deferred);
        this.#deferred = 0;
    }

    #rowContent(item: ResultItem): RowContent {
        const content = new St.BoxLayout({
            name: 'kompas-row-content',
            style_class: 'kompas-row-content',
            x_expand: true,
        });
        // NOTE: an StIcon without an icon has no child (st_icon_update, st-icon.c, tag 51.2), and
        // the stylesheet's `width` fixes the column, so every row's icon and text line up.
        const kind = new St.Icon({
            name: 'kompas-row-kind',
            style_class: 'kompas-row-kind',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const kindIcon = kindIconName(item.kind);
        if (kindIcon !== null) kind.icon_name = kindIcon;
        content.add_child(kind);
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
        const name = nameLabel(item);
        text.add_child(name);
        const description = descriptionLabel(item.description);
        if (description !== null) text.add_child(description);
        content.add_child(text);
        return { content, kind, name, description };
    }

    #makeRow(item: ResultItem, index: number): St.Button {
        const { content, name, description } = this.#rowContent(item);
        const row = new St.Button({
            name: 'kompas-row',
            style_class: 'popup-menu-item kompas-row',
            can_focus: false,
            track_hover: false,
            x_expand: true,
            button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.SECONDARY,
            child: content,
        });
        labelRow(row, name, description);
        // NOTE: js/ui/environment.js (tag 51.2) registers Clutter.Actor as destroyable,
        // so destroying a row on the next render disconnects its handler.
        this.#signals.connectToOwned(row, 'clicked', (_row, button) => {
            if (button === Clutter.BUTTON_SECONDARY) this.#deferShowActions(item);
            else this.#activate(index, ctrlHeld());
        });
        return row;
    }

    #makeActionRow(action: ActionId, index: number): St.Button {
        const label = new St.Label({
            text: actionLabel(action),
            name: 'kompas-action-label',
            style_class: 'kompas-action-label',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const row = new St.Button({
            name: 'kompas-action-row',
            style_class: 'popup-menu-item kompas-row kompas-action-row',
            can_focus: false,
            track_hover: false,
            x_expand: true,
            child: label,
        });
        labelRow(row, label, null);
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
            this.#onPointerMotion(event);
            return Clutter.EVENT_PROPAGATE;
        });
    }

    /** Selects row `index`; `scroll` is false for a hover, which moves neither list nor anchor. */
    #select(index: number, scroll = true): void {
        if (scroll) {
            const [x, y] = global.get_pointer();
            this.#anchor = [x, y];
        }
        this.#rows[this.#selected]?.remove_style_pseudo_class('selected');
        this.#selected = index;
        const row = this.#rows[index];
        if (row === undefined) return;
        row.add_style_pseudo_class('selected');
        if (scroll) this.#scrollTo(row);
    }

    // NOTE: docs/architecture.md section 5.6: the row under the pointer becomes the selected one,
    // as PopupBaseMenuItem makes the hovered item active (js/ui/popupMenu.js, tag 51.2). The
    // seat can send a 1 px motion after a click, so the pointer must leave its anchor first.
    #onPointerMotion(event: Clutter.Event): void {
        const [x, y] = event.get_coords();
        const [anchorX, anchorY] = this.#anchor;
        if (Math.hypot(x - anchorX, y - anchorY) <= HOVER_SLOP_PX) return;
        this.#anchor = [Number.NaN, Number.NaN];
        const actor = global.stage.get_event_actor(event);
        if (actor === null) return;
        const index = this.#rows.findIndex((row) => row.contains(actor));
        if (index !== -1 && index !== this.#selected) this.#select(index, false);
    }

    #scrollTo(row: St.Button): void {
        const adjustment = this.#scroll.vadjustment;
        const box = row.get_allocation_box();
        const top = adjustment.value;
        const page = adjustment.page_size;
        if (box.y1 < top) adjustment.value = box.y1;
        else if (box.y2 > top + page) adjustment.value = box.y2 - page;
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
        // NOTE: docs/architecture.md section 7.2: a paste takes the session, so close() does
        // not dispose the virtual keyboard it pastes with.
        const session = action === 'paste' ? this.#takeSession() : null;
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
        const outcome = onListKey(this.#mode, key, this.#selected, this.#rows.length);
        switch (outcome.kind) {
            case 'move':
                this.#select(outcome.selected);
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
