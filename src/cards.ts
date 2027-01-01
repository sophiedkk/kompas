import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { gettext as _, ngettext } from 'resource:///org/gnome/shell/extensions/extension.js';

import type { MoreResults } from './lib/providers.js';
import type { CardHeading, CardSearch, ResultPart } from './result.js';
import { makeTileGrid } from './tiles.js';

// The room of the name on up to two lines, then an ellipsis, which the stylesheet's
// max-height gives (st_theme_node_adjust_preferred_height in st-theme-node.c, tag 51.2).
function headingName(name: string): St.Label {
    const label = new St.Label({
        name: 'kompas-group-name',
        style_class: 'kompas-group-name',
        text: name,
    });
    const text = label.clutter_text;
    text.line_wrap = true;
    text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    text.ellipsize = Pango.EllipsizeMode.END;
    return label;
}

// NOTE: setMoreCount in js/ui/search.js (tag 51.2) shows "%d more" under the app's name.
function moreText(more: MoreResults): string | null {
    if (more === 'some') return _('More');
    if (more === 0) return null;
    return ngettext('%d more', '%d more', more).replace('%d', String(more));
}

/** A card's heading, beside its rows: its icon and name (docs/architecture.md section 5.10). */
export class HeadingView {
    readonly actor: St.Bin;
    /** The heading as a button, when an app stands behind the card (section 5.11). */
    readonly button: St.Button | null;
    readonly #icon: St.Icon;
    readonly #text: St.BoxLayout;
    readonly #more: St.Label;
    readonly #hasIcon: boolean;
    #search: CardSearch | null = null;

    // NOTE: docs/architecture.md section 5.2: ATK_ROLE_HEADING is "a heading for content which
    // follows it" (atk/atkobject.h, at-spi2-core 2.62.2), for a button too, whose own role it
    // replaces. The accessible name stays when the label is hidden.
    constructor({ name, gicon, opensApp }: CardHeading) {
        this.#hasIcon = gicon !== null;
        const params = {
            name: 'kompas-group-header',
            style_class: 'kompas-group-header',
            accessible_role: Atk.Role.HEADING,
            accessible_name: name,
            y_align: Clutter.ActorAlign.START,
        };
        // NOTE: docs/architecture.md section 5.11: without key focus the arrows keep to the
        // results. St.Button's default button_mask takes the primary button only (st-button.c).
        this.button =
            opensApp === true
                ? new St.Button({ ...params, can_focus: false, track_hover: true })
                : null;
        this.actor = this.button ?? new St.Bin(params);
        this.#icon = new St.Icon({
            name: 'kompas-group-icon',
            style_class: 'kompas-group-icon',
            gicon,
            fallback_icon_name: 'application-x-executable',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.#text = new St.BoxLayout({
            name: 'kompas-group-text',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.#more = new St.Label({
            name: 'kompas-group-more',
            style_class: 'kompas-group-more',
            visible: false,
        });
        this.#text.add_child(headingName(name));
        this.#text.add_child(this.#more);
        const content = new St.BoxLayout({ style_class: 'kompas-group-content' });
        content.add_child(this.#icon);
        content.add_child(this.#text);
        this.actor.set_child(content);
        this.setNarrow(false);
    }

    /** What a click opens now, which a later answer of the same query can change. */
    get search(): CardSearch | null {
        return this.#search;
    }

    update(search: CardSearch | null): void {
        this.#search = search;
        const text = moreText(search?.more ?? 0);
        this.#more.text = text ?? '';
        this.#more.visible = text !== null;
        // The stylesheet then keeps room for the third line.
        if (text === null) this.actor.remove_style_class_name('kompas-has-more');
        else this.actor.add_style_class_name('kompas-has-more');
    }

    /** A narrow heading shows its icon alone, so an app without one gets a stand-in. */
    setNarrow(narrow: boolean): void {
        if (narrow) this.actor.add_style_class_name('kompas-narrow');
        else this.actor.remove_style_class_name('kompas-narrow');
        this.#text.visible = !narrow;
        this.#icon.visible = narrow || this.#hasIcon;
    }
}

/** The actors of one part of the list. */
export interface PartView {
    readonly actor: St.BoxLayout;
    /** Holds the part's rows, or its icons. */
    readonly rows: St.Widget;
    readonly heading: HeadingView | null;
    /** How many icons the row part holds on a line; other parts ignore it. */
    setColumns(columns: number): void;
}

function rowBox(): St.BoxLayout {
    return new St.BoxLayout({
        name: 'kompas-card-rows',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });
}

// NOTE: docs/architecture.md sections 5.10 and 5.12: every part but the row of icons and the
// web search row is a card. The class `kompas-part-<kind>` names the part for the stylesheet
// and the shell checks.
/** An empty part: its heading, when its card has one, beside the box of its rows. */
export function makePartView({ kind, card }: ResultPart): PartView {
    const framed = kind === 'first' || kind === 'card';
    const actor = new St.BoxLayout({
        name: framed ? 'kompas-card' : 'kompas-bare',
        style_class: framed ? `kompas-card kompas-part-${kind}` : `kompas-part-${kind}`,
        x_expand: true,
    });
    const heading = card?.heading ? new HeadingView(card.heading) : null;
    const grid = kind === 'row' ? makeTileGrid() : null;
    const rows = grid?.actor ?? rowBox();
    if (heading !== null) actor.add_child(heading.actor);
    actor.add_child(rows);
    return {
        actor,
        rows,
        heading,
        setColumns: (columns) => grid?.setColumns(columns),
    };
}
