import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import type { CardHeading, ResultPart } from './result.js';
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

/** A card's heading, beside its rows: its icon and name (docs/architecture.md section 5.10). */
export class HeadingView {
    readonly actor: St.BoxLayout;
    readonly #icon: St.Icon;
    readonly #text: St.BoxLayout;
    readonly #hasIcon: boolean;

    // NOTE: docs/architecture.md section 5.2: ATK_ROLE_HEADING is "a heading for content which
    // follows it" (atk/atkobject.h, at-spi2-core 2.62.2). The accessible name stays when the
    // label is hidden.
    constructor({ name, gicon }: CardHeading) {
        this.#hasIcon = gicon !== null;
        this.actor = new St.BoxLayout({
            name: 'kompas-group-header',
            style_class: 'kompas-group-header',
            accessible_role: Atk.Role.HEADING,
            accessible_name: name,
            y_align: Clutter.ActorAlign.START,
        });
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
        this.#text.add_child(headingName(name));
        this.actor.add_child(this.#icon);
        this.actor.add_child(this.#text);
        this.setNarrow(false);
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
