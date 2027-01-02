import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { gettext as _, ngettext } from 'resource:///org/gnome/shell/extensions/extension.js';

import { arrowIcon } from './arrow-icon.js';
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

function headingText(name: string): { text: St.BoxLayout; label: St.Label; more: St.Label } {
    const text = new St.BoxLayout({
        name: 'kompas-group-text',
        style_class: 'kompas-group-text',
        y_align: Clutter.ActorAlign.CENTER,
    });
    const label = headingName(name);
    const more = new St.Label({
        name: 'kompas-group-more',
        style_class: 'kompas-group-more',
        y_align: Clutter.ActorAlign.CENTER,
        visible: false,
    });
    text.add_child(label);
    text.add_child(more);
    return { text, label, more };
}

/**
 * A card's heading: its icon and name beside the rows, or its name above them in a narrow
 * list (docs/architecture.md section 5.10).
 */
export class HeadingView {
    readonly actor: St.Bin;
    /** The heading as a button, when an app stands behind the card (section 5.11). */
    readonly button: St.Button | null;
    readonly #content: St.BoxLayout;
    readonly #icon: St.Icon;
    readonly #text: St.BoxLayout;
    readonly #name: St.Label;
    readonly #more: St.Label;
    readonly #title: string;
    #search: CardSearch | null = null;

    // NOTE: docs/architecture.md section 5.2: ATK_ROLE_HEADING is "a heading for content which
    // follows it" (atk/atkobject.h, at-spi2-core 2.62.2), for a button too, whose own role it
    // replaces.
    constructor({ name, gicon, opensApp }: CardHeading, direction: Clutter.TextDirection) {
        const params = {
            name: 'kompas-group-header',
            style_class: 'kompas-group-header',
            accessible_role: Atk.Role.HEADING,
            accessible_name: name,
            // The name's x_expand would otherwise spread to the heading and widen it.
            x_expand: false,
        };
        // NOTE: docs/architecture.md section 5.11: without key focus the arrows keep to the
        // results. St.Button's default button_mask takes the primary button only (st-button.c).
        this.button =
            opensApp === true
                ? new St.Button({ ...params, can_focus: false, track_hover: true })
                : null;
        this.actor = this.button ?? new St.Bin(params);
        this.#title = name;
        this.#icon = new St.Icon({
            name: 'kompas-group-icon',
            style_class: 'kompas-group-icon',
            gicon,
            fallback_icon_name: 'application-x-executable',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const { text, label, more } = headingText(name);
        this.#text = text;
        this.#name = label;
        this.#more = more;
        this.#content = new St.BoxLayout({ style_class: 'kompas-group-content' });
        this.#content.add_child(this.#icon);
        this.#content.add_child(text);
        if (this.button !== null) this.#content.add_child(openArrow(direction));
        this.actor.set_child(this.#content);
        this.setNarrow(false);
    }

    /** What a click opens now, which a later answer of the same query can change. */
    get search(): CardSearch | null {
        return this.#search;
    }

    update(search: CardSearch | null, more: MoreResults): void {
        this.#search = search;
        const text = moreText(more);
        this.#more.text = text ?? '';
        this.#more.visible = text !== null;
        // A screen reader reads the heading's name, not the labels in it.
        this.actor.accessible_name = text === null ? this.#title : `${this.#title}, ${text}`;
        // The stylesheet then keeps room for the third line.
        if (text === null) this.actor.remove_style_class_name('kompas-has-more');
        else this.actor.add_style_class_name('kompas-has-more');
    }

    /** A narrow heading is one line above its rows: the name and the count, without the icon. */
    setNarrow(narrow: boolean): void {
        this.actor.add_style_class_name(narrow ? 'kompas-narrow' : 'kompas-wide');
        this.actor.remove_style_class_name(narrow ? 'kompas-wide' : 'kompas-narrow');
        // A narrow one is as wide as its line, so a button's hover fill hugs it.
        this.actor.x_align = narrow ? Clutter.ActorAlign.START : Clutter.ActorAlign.FILL;
        this.actor.y_align = Clutter.ActorAlign.START;
        this.#icon.visible = !narrow;
        this.#text.x_expand = !narrow;
        this.#text.orientation = narrow
            ? Clutter.Orientation.HORIZONTAL
            : Clutter.Orientation.VERTICAL;
        const name = this.#name.clutter_text;
        name.line_wrap = !narrow;
    }
}

// The mark of a heading that opens its app (section 5.11), which a plain one lacks.
function openArrow(direction: Clutter.TextDirection): St.Icon {
    return new St.Icon({
        name: 'kompas-group-arrow',
        style_class: 'kompas-group-arrow',
        icon_name: arrowIcon('forward', direction),
        y_align: Clutter.ActorAlign.CENTER,
    });
}

/** The actors of one part of the list. */
export interface PartView {
    readonly actor: St.BoxLayout;
    /** Holds the part's rows, or its icons. */
    readonly rows: St.Widget;
    readonly heading: HeadingView | null;
    /** How many icons the row part holds on a line; other parts ignore it. */
    setColumns(columns: number): void;
    /** Lays the part out for a narrow or wide list. */
    fit(narrow: boolean): void;
}

function rowBox(): St.BoxLayout {
    return new St.BoxLayout({
        name: 'kompas-card-rows',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });
}

// The web search row's card has no app behind it, so its heading is no button (section 5.10).
function headingOf({ kind, card }: ResultPart): CardHeading | null {
    if (kind !== 'last') return card?.heading ?? null;
    return { name: _('Web'), gicon: Gio.ThemedIcon.new('web-browser-symbolic') };
}

/** An empty part: its heading, when its card has one, beside the box of its rows. */
export function makePartView(part: ResultPart, direction: Clutter.TextDirection): PartView {
    // NOTE: docs/architecture.md sections 5.10 and 5.12: every part but the row of icons is a
    // card. The class `kompas-part-<kind>` names the part for the stylesheet and shell checks.
    const { kind } = part;
    const framed = kind !== 'row';
    const actor = new St.BoxLayout({
        name: framed ? 'kompas-card' : 'kompas-bare',
        style_class: framed ? `kompas-card kompas-part-${kind}` : `kompas-part-${kind}`,
        x_expand: true,
    });
    const shown = headingOf(part);
    const heading = shown === null ? null : new HeadingView(shown, direction);
    // NOTE: docs/architecture.md section 5.15: Orca speaks a named grouping as the selection
    // enters it, and skips one without a name (ax_utilities.py and speech_generator.py, Orca 51.2).
    if (shown !== null)
        actor.set({ accessible_name: shown.name, accessible_role: Atk.Role.GROUPING });
    const grid = kind === 'row' ? makeTileGrid() : null;
    const rows = grid?.actor ?? rowBox();
    if (heading !== null) actor.add_child(heading.actor);
    actor.add_child(rows);
    return {
        actor,
        rows,
        heading,
        setColumns: (columns) => grid?.setColumns(columns),
        fit: (narrow) => {
            if (heading === null) return;
            heading.setNarrow(narrow);
            actor.orientation = narrow
                ? Clutter.Orientation.VERTICAL
                : Clutter.Orientation.HORIZONTAL;
        },
    };
}
