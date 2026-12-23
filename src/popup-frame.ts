import Clutter from 'gi://Clutter';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { PopupEntry } from './entry.js';
import { noResultsLabel } from './rows.js';

/** The popup's actors, parented as they stay while the popup lives (docs/architecture.md section 5). */
export interface PopupFrame {
    readonly root: St.Widget;
    readonly box: St.BoxLayout;
    readonly entry: PopupEntry;
    readonly list: St.BoxLayout;
    readonly scroll: St.ScrollView;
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
        visible: false,
        child: list,
    });
    const noResults = noResultsLabel();
    box.add_child(entry.actor);
    // NOTE: docs/architecture.md section 10.3: the label sits between the entry and the list,
    // so it shows above the web search row.
    box.add_child(noResults);
    box.add_child(scroll);
    root.add_child(box);
    return { root, box, entry, list, scroll, noResults };
}
