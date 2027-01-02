import Clutter from 'gi://Clutter';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { PopupEntry } from './entry.js';
import { limitedWidth } from './lib/preview.js';
import { noResultsLabel } from './rows.js';

/** The popup's actors, parented as they stay while the popup lives (docs/architecture.md section 5). */
export interface PopupFrame {
    readonly root: St.Widget;
    readonly box: St.BoxLayout;
    readonly entry: PopupEntry;
    readonly list: St.BoxLayout;
    readonly scroll: St.ScrollView;
    /** Holds the list, and the preview pane beside it (section 5.9). */
    readonly content: St.BoxLayout;
    readonly noResults: St.Label;
}

export function makeFrame(): PopupFrame {
    // NOTE: docs/architecture.md section 5.5: a reactive root over the whole
    // monitor catches the click outside, as js/ui/modalDialog.js does (tag 51.2).
    const root = new St.Widget({
        name: 'kompas-popup',
        reactive: true,
        visible: false,
        layout_manager: new Clutter.BinLayout(),
    });
    const box = new St.BoxLayout({
        name: 'kompas-box',
        style_class: 'popup-menu-content kompas-box',
        // NOTE: docs/architecture.md section 5.15: a panel, Clutter's default role. In a dialog,
        // Orca 51.2 speaks every label that changes (scripts/apps/gnome-shell/script.py).
        accessible_name: 'Kompas',
        orientation: Clutter.Orientation.VERTICAL,
        // NOTE: Clutter.BinLayout reads a child's alignment only when it expands, and
        // starts a child with a fixed position there (clutter-bin-layout.c, Mutter 51.2).
        x_expand: true,
        y_expand: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.START,
    });
    const entry = new PopupEntry(_('Type to search'));
    // NOTE: docs/architecture.md section 5.6: an event reaches only reactive actors on its
    // way (clutter_actor_collect_event_actors, clutter-actor.c, Mutter 51.2), and the list
    // reads the pointer's motion over its rows.
    const list = new St.BoxLayout({
        name: 'kompas-results-list',
        style_class: 'kompas-results-list',
        orientation: Clutter.Orientation.VERTICAL,
        reactive: true,
        x_expand: true,
    });
    // NOTE: docs/architecture.md section 5.2: without the overlay, st_scroll_view_allocate
    // (st-scroll-view.c, tag 51.2) narrows the list by the bar, so the bar never covers a row.
    const scroll = new St.ScrollView({
        name: 'kompas-results',
        style_class: 'kompas-results',
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
        overlay_scrollbars: false,
        x_expand: true,
        // The pane can be taller than the list, which keeps its own height.
        y_align: Clutter.ActorAlign.START,
        visible: false,
        child: list,
    });
    // NOTE: docs/architecture.md section 5.9: a horizontal box, so right to left mirrors it.
    const content = new St.BoxLayout({
        name: 'kompas-content',
        style_class: 'kompas-content',
        x_expand: true,
        visible: false,
    });
    content.add_child(scroll);
    const noResults = noResultsLabel();
    box.add_child(entry.actor);
    // NOTE: docs/architecture.md section 10.3: the label sits between the entry and the list,
    // so it shows above the web search row.
    box.add_child(noResults);
    box.add_child(content);
    root.add_child(box);
    return { root, box, entry, list, scroll, content, noResults };
}

// NOTE: docs/architecture.md section 5.9: St has no percentage widths, so the wanted width is
// compared in pixels. St multiplies a CSS px by the scale factor (st-theme-node.c, tag 51.2).
/**
 * Gives `box` a width of `widthEm`, at most 90% of a monitor `monitorWidth` pixels wide, and
 * returns the content width it takes and the size of an em, both in pixels.
 */
export function setBoxWidth(
    box: St.BoxLayout,
    widthEm: number,
    monitorWidth: number,
): { contentPx: number; emPx: number } {
    box.set_style(`width: ${String(widthEm)}em;`);
    const node = box.get_theme_node();
    const inset = [St.Side.LEFT, St.Side.RIGHT].reduce(
        (sum, side) => sum + node.get_padding(side) + node.get_border_width(side),
        0,
    );
    const wanted = node.get_length('width');
    const emPx = wanted / widthEm;
    const limit = limitedWidth(wanted, monitorWidth, inset);
    if (limit === null) return { contentPx: wanted, emPx };
    const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
    box.set_style(`width: ${String(limit / scale)}px;`);
    return { contentPx: limit, emPx };
}
