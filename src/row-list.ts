import type Clutter from 'gi://Clutter';
import type St from 'gi://St';

import { groupHeaders } from './lib/selection.js';
import type { ResultItem } from './result.js';
import { makeHeader, showActionsButton } from './rows.js';

// NOTE: docs/architecture.md section 5.6: a hover selects once the pointer is more than this
// far from where it was at the last keyboard or list change. Our own design.
const HOVER_SLOP_PX = 2;

/** The rows the popup's list shows, which of them is selected, and how the pointer moves it. */
export class RowList {
    readonly #list: St.BoxLayout;
    readonly #scroll: St.ScrollView;
    // Where the pointer was when something other than the pointer last selected a row.
    #anchor: [number, number] = [Number.NaN, Number.NaN];
    // The selectable rows the list shows: one per result, or one per action of the action list.
    #rows: St.Button[] = [];
    // The group header right above each result row, or null; headers are never in #rows.
    #headers: (St.BoxLayout | null)[] = [];
    #selected = -1;
    readonly #selectionChanged: () => void;

    /** `selectionChanged` runs after each `select`, the hover's included. */
    constructor(list: St.BoxLayout, scroll: St.ScrollView, selectionChanged: () => void) {
        this.#list = list;
        this.#scroll = scroll;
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
        this.#rows = [];
        this.#headers = [];
    }

    /** Drops the references to rows the destroyed popup no longer owns. */
    forget(): void {
        this.#rows = [];
        this.#headers = [];
    }

    // Rows before `keep` show the same items at the same place, so they stay: a click that is
    // under way on one of them is not lost when late results arrive (section 8.1). A header
    // depends on its row and the row before it, so the headers before `keep` stay too.
    renderFrom(
        items: readonly ResultItem[],
        keep: number,
        makeRow: (item: ResultItem, index: number) => St.Button,
    ): void {
        this.#rows[this.#selected]?.remove_style_pseudo_class('selected');
        for (const row of this.#rows.slice(keep)) row.destroy();
        for (const header of this.#headers.slice(keep)) header?.destroy();
        const names = groupHeaders(items.map((item) => item.group));
        const added = items.slice(keep).map((item, offset) => makeRow(item, keep + offset));
        const headers = items.slice(keep).map((item, offset) => {
            return (names[keep + offset] ?? null) === null || item.group === null
                ? null
                : makeHeader(item.group);
        });
        added.forEach((row, offset) => {
            const at = keep + offset;
            const followsGroup =
                items[at]?.group === null && (items[at - 1]?.group ?? null) !== null;
            if (followsGroup) row.add_style_class_name('kompas-after-group');
            const header = headers[offset] ?? null;
            if (header) this.#list.add_child(header);
            this.#list.add_child(row);
        });
        this.#rows = [...this.#rows.slice(0, keep), ...added];
        this.#headers = [...this.#headers.slice(0, keep), ...headers];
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

    /** Selects row `index`; `scroll` is false for a hover, which moves neither list nor anchor. */
    select(index: number, scroll = true): void {
        if (scroll) {
            const [x, y] = global.get_pointer();
            this.#anchor = [x, y];
        }
        this.#rows[this.#selected]?.remove_style_pseudo_class('selected');
        this.#selected = index;
        // Rows kept by renderFrom() may still show their button, so every row is set.
        this.#rows.forEach((row, at) => {
            showActionsButton(row, at === index);
        });
        const row = this.#rows[index];
        row?.add_style_pseudo_class('selected');
        if (scroll && row !== undefined) this.#scrollTo(row);
        this.#selectionChanged();
    }

    /** Puts `row` in the place of row `index` and keeps the selection. */
    replace(index: number, row: St.Button): void {
        const old = this.#rows[index];
        if (old === undefined) return;
        this.#list.insert_child_above(row, old);
        old.destroy();
        this.#rows[index] = row;
        this.select(this.#selected, false);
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
        if (index !== this.#selected) this.select(index, false);
        return true;
    }

    #scrollTo(row: St.Button): void {
        const adjustment = this.#scroll.vadjustment;
        const box = row.get_allocation_box();
        const top = adjustment.value;
        const page = adjustment.page_size;
        if (box.y1 < top) adjustment.value = box.y1;
        else if (box.y2 > top + page) adjustment.value = box.y2 - page;
    }
}
