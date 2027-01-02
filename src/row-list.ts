import type Clutter from 'gi://Clutter';
import type St from 'gi://St';

import { CardList, type Listed, type ListMakers } from './card-list.js';
import { pageSelection } from './lib/selection.js';
import { boxInList } from './row-position.js';
import { showActionsButton } from './rows.js';

// NOTE: docs/architecture.md section 5.6: a hover selects once the pointer is more than this
// far from where it was at the last keyboard or list change. Our own design.
const HOVER_SLOP_PX = 2;

/**
 * How far `select` scrolls: to its row and the heading above it, for a selection you make; just
 * to the row, for a late result; or not at all, for a hover.
 */
export type Reveal = 'heading' | 'row' | 'none';

/** The rows the popup's list shows, which of them is selected, and how the pointer moves it. */
export class RowList {
    readonly #list: St.BoxLayout;
    readonly #scroll: St.ScrollView;
    // Where the pointer was when something other than the pointer last selected a row.
    #anchor: [number, number] = [Number.NaN, Number.NaN];
    // The selectable rows the list shows: one per result, or one per action of the action list.
    #rows: St.Button[] = [];
    readonly #cards: CardList;
    #selected = -1;
    // How many icons stand on one line of the row part.
    #columns = 1;
    readonly #selectionChanged: () => void;

    /** `selectionChanged` runs after each `select`, the hover's included. */
    constructor(list: St.BoxLayout, scroll: St.ScrollView, selectionChanged: () => void) {
        this.#list = list;
        this.#scroll = scroll;
        this.#cards = new CardList(list);
        this.#selectionChanged = selectionChanged;
    }

    get selectedRow(): St.Button | null {
        return this.#rows[this.#selected] ?? null;
    }

    get count(): number {
        return this.#rows.length;
    }

    get selected(): number {
        return this.#selected;
    }

    get scrollPosition(): number {
        return this.#scroll.vadjustment.value;
    }

    set scrollPosition(value: number) {
        this.#scroll.vadjustment.value = value;
    }

    clear(): void {
        this.#list.destroy_all_children();
        // The action list's rows touch; only the parts of a results list stand apart.
        this.#list.remove_style_class_name('kompas-cards');
        this.forget();
    }

    /** Drops the references to rows the destroyed popup no longer owns. */
    forget(): void {
        this.#rows = [];
        this.#cards.forget();
    }

    setNarrow(narrow: boolean): void {
        this.#cards.setNarrow(narrow);
    }

    setColumns(columns: number): void {
        this.#columns = columns;
        this.#cards.setColumns(columns);
    }

    /** Shows the results in their parts, with no selection; the caller then selects. */
    render(listed: Listed, make: ListMakers): void {
        this.#rows[this.#selected]?.remove_style_pseudo_class('selected');
        this.#list.add_style_class_name('kompas-cards');
        this.#rows = this.#cards.render(listed, make);
        this.#scroll.visible = this.#rows.length > 0;
        this.#selected = -1;
    }

    /** Replaces the list with `header` above `rows`, scrolled to the top and with no selection. */
    showActions(header: St.Button, rows: St.Button[]): void {
        this.clear();
        this.#list.add_child(header);
        this.#rows = rows;
        for (const row of rows) this.#list.add_child(row);
        this.#scroll.visible = true;
        this.#scroll.vadjustment.value = 0;
        this.#selected = -1;
    }

    /** The row Page Up (-1) or Page Down (1) selects (section 5.6). */
    pageTarget(step: -1 | 1): number {
        const rows = this.#rows.map((row) => boxInList(row, this.#list));
        return pageSelection(rows, this.#selected, this.#scroll.vadjustment.page_size, step);
    }

    /** Selects row `index`; a hover (`none`) moves neither list nor anchor. */
    select(index: number, reveal: Reveal = 'heading'): void {
        if (reveal !== 'none') {
            const [x, y] = global.get_pointer();
            this.#anchor = [x, y];
        }
        this.#rows[this.#selected]?.remove_style_pseudo_class('selected');
        this.#selected = index;
        // Rows kept by render() may still show their button, so every row is set.
        this.#rows.forEach((row, at) => {
            showActionsButton(row, at === index);
        });
        const row = this.#rows[index];
        row?.add_style_pseudo_class('selected');
        if (reveal !== 'none' && row !== undefined) this.#scrollTo(row, reveal === 'heading');
        this.#selectionChanged();
    }

    // NOTE: docs/architecture.md section 5.10: a new width can move the headings above their
    // rows, so the list scrolls just enough; select() also has the pane follow.
    keepSelectionInView(): void {
        this.select(this.#selected, 'row');
    }

    /** Puts `row` in the place of row `index` of the action list and keeps the selection. */
    replace(index: number, row: St.Button): void {
        const old = this.#rows[index];
        if (old === undefined) return;
        this.#list.insert_child_above(row, old);
        old.destroy();
        this.#rows[index] = row;
        this.select(this.#selected, 'none');
    }

    // NOTE: docs/architecture.md section 5.6: the row under the pointer becomes the selected one,
    // as PopupBaseMenuItem makes the hovered item active (js/ui/popupMenu.js, tag 51.2). The
    // seat can send a 1 px motion after a click, so the pointer must leave its anchor first.
    /** True when the motion is a hover over a row, the selected one included. */
    onPointerMotion(event: Clutter.Event): boolean {
        const [x, y] = event.get_coords();
        const [anchorX, anchorY] = this.#anchor;
        if (Math.hypot(x - anchorX, y - anchorY) <= HOVER_SLOP_PX) return false;
        this.#anchor = [Number.NaN, Number.NaN];
        const actor = global.stage.get_event_actor(event);
        if (actor === null) return false;
        const index = this.#rows.findIndex((row) => row.contains(actor));
        if (index === -1) return false;
        if (index !== this.#selected) this.select(index, 'none');
        return true;
    }

    // NOTE: docs/architecture.md section 5.10: a selection you make shows a card's first row with
    // its top edge, an icon of the first line with the top of the list; else just enough.
    #scrollTo(row: St.Button, withHeading: boolean): void {
        const adjustment = this.#scroll.vadjustment;
        const { y1, y2 } = boxInList(row, this.#list);
        const start = (withHeading ? this.#startOf(row) : null) ?? y1;
        const top = adjustment.value;
        const page = adjustment.page_size;
        if (start < top) adjustment.value = start;
        else if (y2 > top + page) adjustment.value = y2 - page;
    }

    // Where the list shows `row` from when it lies above the view, if not from its own top.
    #startOf(row: St.Button): number | null {
        const rows = row.get_parent();
        if (rows === null || rows === this.#list) return null;
        const at = rows.get_children().indexOf(row);
        if (row.has_style_class_name('kompas-tile')) return at < this.#columns ? 0 : null;
        const card = rows.get_parent();
        return at === 0 && card !== null ? boxInList(card, this.#list).y1 : null;
    }
}
