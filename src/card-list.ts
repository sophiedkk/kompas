import type Clutter from 'gi://Clutter';
import type St from 'gi://St';

import { planChildren } from './lib/children.js';
import { type HeadingView, makePartView, type PartView } from './cards.js';
import type { MoreResults } from './lib/providers.js';
import type { CardSearch, ResultItem, ResultPart } from './result.js';

// Puts the wanted actors in `box` in order, leaving those that keep their place untouched.
function placeChildren(box: Clutter.Actor, wanted: readonly Clutter.Actor[]): void {
    const { removed, placed } = planChildren(box.get_children(), wanted);
    for (const child of removed) box.remove_child(child);
    for (const { child, index, added } of placed) {
        if (added) box.insert_child_at_index(child, index);
        else box.set_child_at_index(child, index);
    }
}

/** What the list asks of the popup for the actors it makes. */
export interface ListMakers {
    /** The actor of a result that stands in a part of `kind`. */
    row(item: ResultItem, kind: ResultPart['kind']): St.Button;
    /** Connects the click of a new heading that opens an app (section 5.11). */
    heading(view: HeadingView, button: St.Button): void;
}

/** What the list shows (docs/architecture.md section 5.10). */
export interface Listed {
    readonly parts: readonly ResultPart[];
    readonly searches: ReadonlyMap<string, CardSearch>;
    readonly more: ReadonlyMap<string, MoreResults>;
}

/**
 * The parts and result rows of the list. A later list of the same query keeps the actor of
 * every result that is the same object, so a click under way on it is not lost when late
 * results arrive (docs/architecture.md section 6.4).
 */
export class CardList {
    readonly #list: St.BoxLayout;
    #parts = new Map<string, PartView>();
    #rows = new Map<ResultItem, St.Button>();
    #narrow = false;
    #columns = 1;

    constructor(list: St.BoxLayout) {
        this.#list = list;
    }

    /** Drops the references to the actors, which the caller destroys or already did. */
    forget(): void {
        this.#parts = new Map();
        this.#rows = new Map();
    }

    /** Headings stand above their rows while the list is narrow (section 5.10). */
    setNarrow(narrow: boolean): void {
        this.#narrow = narrow;
        this.#fit();
    }

    /** The row of icons holds `columns` of them on a line (section 5.12). */
    setColumns(columns: number): void {
        this.#columns = columns;
        for (const part of this.#parts.values()) part.setColumns(columns);
    }

    /** Shows the parts and returns their rows in the order of the list. */
    render({ parts, searches, more }: Listed, make: ListMakers): St.Button[] {
        const views = new Map(
            parts.map((part) => [part.key, this.#parts.get(part.key) ?? this.#newPart(part, make)]),
        );
        const rows = new Map(
            parts.flatMap((part) =>
                part.items.map((item) => [item, this.#rows.get(item) ?? make.row(item, part.kind)]),
            ),
        );
        const rowsOf = (part: ResultPart): St.Button[] =>
            part.items.flatMap((item) => rows.get(item) ?? []);
        this.#dropGone(views, rows);
        for (const part of parts) this.#detachMoving(views.get(part.key), rowsOf(part));
        for (const part of parts) {
            const view = views.get(part.key);
            if (view !== undefined) placeChildren(view.rows, rowsOf(part));
        }
        placeChildren(
            this.#list,
            [...views.values()].map((view) => view.actor),
        );
        // A heading updates apart from its rows, which can all stay (section 5.11).
        for (const part of parts) {
            const id = part.card?.id ?? '';
            views.get(part.key)?.heading?.update(searches.get(id) ?? null, more.get(id) ?? 0);
        }
        this.#parts = views;
        this.#rows = rows;
        this.#fit();
        return parts.flatMap(rowsOf);
    }

    #newPart(part: ResultPart, make: ListMakers): PartView {
        const view = makePartView(part, this.#list.get_text_direction());
        const button = view.heading?.button ?? null;
        if (view.heading !== null && button !== null) make.heading(view.heading, button);
        view.setColumns(this.#columns);
        return view;
    }

    #fit(): void {
        for (const part of this.#parts.values()) part.fit(this.#narrow);
    }

    // A row that changed parts leaves its old box before it can join the new one.
    #detachMoving(view: PartView | undefined, rows: readonly St.Button[]): void {
        for (const row of rows) {
            const parent = row.get_parent();
            if (parent !== null && parent !== view?.rows) parent.remove_child(row);
        }
    }

    // The rows go first, so none is destroyed with a part it is moving out of.
    #dropGone(
        views: ReadonlyMap<string, PartView>,
        rows: ReadonlyMap<ResultItem, St.Button>,
    ): void {
        for (const [item, row] of this.#rows) if (!rows.has(item)) row.destroy();
        for (const [key, view] of this.#parts) {
            if (views.has(key)) continue;
            view.rows.remove_all_children();
            view.actor.destroy();
        }
    }
}
