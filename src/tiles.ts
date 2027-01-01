import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { hasOtherActions } from './lib/actions.js';
import type { ResultItem } from './result.js';
import { actionsSlot, badgeLabel, labelRow, nameLabel } from './rows.js';

// The tiles of the grid's lines, each at most `columns` long.
function linesOf(children: readonly Clutter.Actor[], columns: number): Clutter.Actor[][] {
    const lines: Clutter.Actor[][] = [];
    for (let at = 0; at < children.length; at += columns)
        lines.push(children.slice(at, at + columns));
    return lines;
}

function lineHeight(line: readonly Clutter.Actor[], width: number): number {
    return Math.max(0, ...line.map((tile) => tile.get_preferred_height(width)[1]));
}

/**
 * Lays the tiles in lines of `columns`, as one block centred in the list, its lines from the
 * start side so the columns stay columns (docs/architecture.md section 5.12). A tile shrinks
 * rather than widen the list, as beside a scroll bar. No specification governs this: our own
 * design.
 */
const TileGridLayout = GObject.registerClass(
    { GTypeName: 'KompasTileGridLayout' },
    class TileGridLayout extends Clutter.LayoutManager {
        #columns = 1;

        setColumns(columns: number): void {
            if (columns === this.#columns) return;
            this.#columns = columns;
            this.layout_changed();
        }

        // The width of each tile when the block has `forWidth` pixels, or -1 for no limit.
        #tileWidth(container: Clutter.Actor, forWidth: number): number {
            if (!(container instanceof St.Widget)) return 0;
            const wanted = container.get_theme_node().get_length('-kompas-tile-width');
            const perLine = Math.min(container.get_n_children(), this.#columns);
            if (forWidth < 0 || perLine === 0) return wanted;
            return Math.floor(Math.min(wanted, forWidth / perLine));
        }

        override vfunc_get_preferred_width(container: Clutter.Actor): [number, number] {
            const perLine = Math.min(container.get_n_children(), this.#columns);
            return [0, perLine * this.#tileWidth(container, -1)];
        }

        override vfunc_get_preferred_height(
            container: Clutter.Actor,
            forWidth: number,
        ): [number, number] {
            const width = this.#tileWidth(container, forWidth);
            const height = linesOf(container.get_children(), this.#columns).reduce(
                (sum, line) => sum + lineHeight(line, width),
                0,
            );
            return [height, height];
        }

        override vfunc_allocate(container: Clutter.Actor, allocation: Clutter.ActorBox): void {
            const children = container.get_children();
            const width = this.#tileWidth(container, allocation.get_width());
            const block = width * Math.min(children.length, this.#columns);
            const left = allocation.x1 + Math.floor((allocation.get_width() - block) / 2);
            const rtl = container.get_text_direction() === Clutter.TextDirection.RTL;
            let y1 = allocation.y1;
            for (const line of linesOf(children, this.#columns)) {
                const y2 = y1 + lineHeight(line, width);
                line.forEach((tile, column) => {
                    const x1 = rtl ? left + block - (column + 1) * width : left + column * width;
                    tile.allocate(new Clutter.ActorBox({ x1, y1, x2: x1 + width, y2 }));
                });
                y1 = y2;
            }
        }
    },
);

/** The box of the row part's tiles. */
export function makeTileGrid(): { actor: St.Widget; setColumns: (columns: number) => void } {
    const layout = new TileGridLayout();
    const actor = new St.Widget({
        name: 'kompas-card-rows',
        style_class: 'kompas-icon-grid',
        layout_manager: layout,
        x_expand: true,
    });
    return {
        actor,
        setColumns: (columns) => {
            layout.setColumns(columns);
        },
    };
}

// The icon, the name on up to three lines and any badge, from the top of the tile down.
function tileColumn(item: ResultItem): { column: St.BoxLayout; name: St.Label; badge: St.Label[] } {
    const column = new St.BoxLayout({
        name: 'kompas-tile-column',
        style_class: 'kompas-tile-column',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
        y_align: Clutter.ActorAlign.START,
    });
    column.add_child(
        new St.Icon({
            name: 'kompas-row-icon',
            style_class: 'kompas-tile-icon',
            gicon: item.gicon,
            fallback_icon_name: 'application-x-executable',
            x_align: Clutter.ActorAlign.CENTER,
        }),
    );
    const name = nameLabel(item);
    name.add_style_class_name('kompas-tile-name');
    // The stylesheet's max-height ends the third line with an ellipsis.
    name.clutter_text.set({
        line_wrap: true,
        line_wrap_mode: Pango.WrapMode.WORD_CHAR,
        ellipsize: Pango.EllipsizeMode.END,
    });
    column.add_child(name);
    const badge = badgeLabel(item.badge);
    if (badge !== null) {
        // An alias of up to 32 characters is wider than a tile, unlike a command's state.
        badge.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        badge.x_align = Clutter.ActorAlign.CENTER;
        column.add_child(badge);
    }
    return { column, name, badge: badge === null ? [] : [badge] };
}

/** An app's or command's tile; the caller connects its `clicked` signal. */
export function makeResultTile(item: ResultItem): St.Button {
    // NOTE: docs/architecture.md section 5.12: one child holds the column and the actions
    // button's slot, so the button stays a descendant of the tile and section 5.6 holds.
    const content = new St.Widget({
        name: 'kompas-row-content',
        style_class: 'kompas-tile-content',
        layout_manager: new Clutter.BinLayout(),
        x_expand: true,
        y_expand: true,
    });
    const tile = new St.Button({
        name: 'kompas-row',
        style_class: 'popup-menu-item kompas-tile',
        can_focus: false,
        track_hover: false,
        button_mask: St.ButtonMask.PRIMARY | St.ButtonMask.SECONDARY,
        child: content,
    });
    const { column, name, badge } = tileColumn(item);
    content.add_child(column);
    if (hasOtherActions(item.actions)) {
        const slot = actionsSlot(tile);
        // NOTE: clutter_actor_allocate_align_fill mirrors END right to left, and BinLayout
        // reads a child's alignment only when it expands (clutter-actor.c and
        // clutter-bin-layout.c, Mutter 51.2).
        slot.set({
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.START,
        });
        content.add_child(slot);
    }
    labelRow(tile, name, badge);
    // NOTE: docs/architecture.md section 5.12: a hidden label loses ATK_STATE_VISIBLE
    // (clutter-actor.c, Mutter 51.2), so the description sits on the tile's accessible.
    if (item.description !== null) tile.get_accessible().set_description(item.description);
    return tile;
}
