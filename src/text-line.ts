import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { lineWidths } from './lib/line-widths.js';

// The CSS `spacing` of the widget that uses the layout.
function spacingOf(container: Clutter.Actor): number {
    return container instanceof St.Widget ? container.get_theme_node().get_length('spacing') : 0;
}

function naturalWidth(actor: Clutter.Actor | undefined): number {
    return actor === undefined ? 0 : actor.get_preferred_width(-1)[1];
}

/**
 * Lays a row's name and description on one line, so the description is cut off before the name
 * is (docs/architecture.md section 5.10). An St.BoxLayout shrinks both at once, as each label's
 * minimum is its ellipsis. No specification governs this: our own design.
 */
export const TextLineLayout = GObject.registerClass(
    { GTypeName: 'KompasTextLineLayout' },
    class TextLineLayout extends Clutter.LayoutManager {
        override vfunc_get_preferred_width(container: Clutter.Actor): [number, number] {
            const children = container.get_children();
            const spacing = spacingOf(container) * Math.max(0, children.length - 1);
            const natural = children.reduce((sum, child) => sum + naturalWidth(child), spacing);
            return [children[0]?.get_preferred_width(-1)[0] ?? 0, natural];
        }

        override vfunc_get_preferred_height(container: Clutter.Actor): [number, number] {
            const heights = container.get_children().map((child) => child.get_preferred_height(-1));
            return [
                Math.max(0, ...heights.map(([minimum]) => minimum)),
                Math.max(0, ...heights.map(([, natural]) => natural)),
            ];
        }

        override vfunc_allocate(container: Clutter.Actor, allocation: Clutter.ActorBox): void {
            const [name, description] = container.get_children();
            if (name === undefined) return;
            const spacing = spacingOf(container);
            const widths = lineWidths(allocation.get_width(), spacing, {
                name: naturalWidth(name),
                description: naturalWidth(description),
            });
            const rtl = container.get_text_direction() === Clutter.TextDirection.RTL;
            // `start` counts from the side the text starts from.
            const place = (child: Clutter.Actor, start: number, width: number): void => {
                const [, height] = child.get_preferred_height(width);
                const x1 = Math.floor(rtl ? allocation.x2 - start - width : allocation.x1 + start);
                const y1 = Math.floor(allocation.y1 + (allocation.get_height() - height) / 2);
                child.allocate(new Clutter.ActorBox({ x1, y1, x2: x1 + width, y2: y1 + height }));
            };
            place(name, 0, widths.name);
            if (description !== undefined)
                place(description, widths.name + spacing, widths.description);
        }
    },
);
