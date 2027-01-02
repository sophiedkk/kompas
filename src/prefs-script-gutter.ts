import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk';

// The line numbers of the approval dialog (docs/architecture.md section 10.14).

// Room before the numbers, in pixels.
const PADDING = 8;
// How far a wrapped line stands in, in characters.
const HANGING = 4;

/** A number as the gutter drew it last: its place from the top of the gutter. */
export interface DrawnNumber {
    readonly number: number;
    readonly y: number;
}

// The number and the place of each stored line that starts in sight, or just above it.
function numbersInSight(view: Gtk.TextView, lines: number): DrawnNumber[] {
    const visible = view.get_visible_rect();
    const [iter] = view.get_line_at_y(visible.y);
    const found: DrawnNumber[] = [];
    while (iter.get_line() < lines) {
        const [y] = view.get_line_yrange(iter);
        if (y >= visible.y + visible.height) break;
        const [, at] = view.buffer_to_window_coords(Gtk.TextWindowType.LEFT, 0, y);
        found.push({ number: iter.get_line() + 1, y: at });
        if (!iter.forward_line()) break;
    }
    return found;
}

const LineNumbers = GObject.registerClass(
    { GTypeName: 'KompasScriptLineNumbers' },
    class LineNumbers extends Gtk.Widget {
        lines = 0;
        /** Test hook: what the last snapshot drew. */
        drawn: readonly DrawnNumber[] = [];

        #width(): number {
            const digits = '0'.repeat(String(this.lines).length);
            return this.create_pango_layout(digits).get_pixel_size()[0];
        }

        override vfunc_measure(orientation: Gtk.Orientation): [number, number, number, number] {
            const size = orientation === Gtk.Orientation.HORIZONTAL ? this.#width() + PADDING : 0;
            return [size, size, -1, -1];
        }

        override vfunc_snapshot(snapshot: Gtk.Snapshot): void {
            const view = this.get_ancestor(Gtk.TextView.$gtype);
            if (!(view instanceof Gtk.TextView)) return;
            this.drawn = numbersInSight(view, this.lines);
            const color = this.get_color();
            const width = this.get_width();
            for (const { number, y } of this.drawn) {
                const layout = this.create_pango_layout(String(number));
                const x = width - layout.get_pixel_size()[0];
                snapshot.save();
                snapshot.translate(new Graphene.Point({ x, y }));
                snapshot.append_layout(layout, color);
                snapshot.restore();
            }
        }
    },
);

// NOTE: Pango puts a negative indent on every line of a paragraph but the first
// (pango_layout_set_indent), so a wrapped line stands in from its start.
function hang(view: Gtk.TextView): void {
    const tag = new Gtk.TextTag({ name: 'hanging' });
    view.buffer.tag_table.add(tag);
    view.buffer.apply_tag(tag, ...view.buffer.get_bounds());
    // The font is known once the view is on screen.
    view.connect('map', () => {
        const [width] = view.create_pango_layout('0'.repeat(HANGING)).get_pixel_size();
        tag.indent = -width;
    });
}

/**
 * Numbers the `lines` stored lines of `view`, in a gutter that no text of the view can reach:
 * only the first visual line of a stored line has a number, and the lines it wraps into stand
 * in from it. Call it with the text in the view and the view in `scroller`.
 */
export function numberLines(scroller: Gtk.ScrolledWindow, view: Gtk.TextView, lines: number): void {
    hang(view);
    const numbers = new LineNumbers({
        name: 'kompas-script-numbers',
        accessible_role: Gtk.AccessibleRole.PRESENTATION,
        css_classes: ['dim-label'],
        overflow: Gtk.Overflow.HIDDEN,
    });
    numbers.lines = lines;
    view.set_gutter(Gtk.TextWindowType.LEFT, numbers);
    // NOTE: a gutter keeps what it drew until it is told (gtk_text_view_value_changed in
    // gtk/gtktextview.c, GTK 4.24.2, redraws the view alone). A new width moves lines too.
    const redraw = (): void => {
        numbers.queue_draw();
    };
    for (const adjustment of [scroller.get_vadjustment(), scroller.get_hadjustment()]) {
        adjustment.connect('changed', redraw);
        adjustment.connect('value-changed', redraw);
    }
}
