import Clutter from 'gi://Clutter';

import { arrowKey, modifierHeld } from './keys.js';
import { arrowsFree, iconAfterRefit, iconRow, isIcon, onArrow } from './lib/icon-keys.js';
import { type QueryChoice, selectionIn } from './lib/selection.js';
import type { PopupFrame } from './popup-frame.js';
import type { SearchResults } from './result.js';
import type { RowList } from './row-list.js';

/**
 * The popup's side of the row of icons (docs/architecture.md section 5.12): the arrow keys,
 * the hover's part in them, and the selection when the row gets shorter.
 */
export class PopupIcons {
    readonly #view: RowList;
    readonly #choice: QueryChoice;
    readonly #frame: PopupFrame;
    // How many icons fit on a line.
    #columns = 1;
    // A shorter row dropped the icon whose actions are listed.
    #dropped = false;

    constructor(view: RowList, choice: QueryChoice, frame: PopupFrame) {
        this.#view = view;
        this.#choice = choice;
        this.#frame = frame;
    }

    setColumns(columns: number): void {
        this.#columns = columns;
        this.#view.setColumns(columns);
    }

    /** Runs an arrow key over the results `found`; false leaves the key to others. */
    onKey(symbol: number, found: SearchResults): boolean {
        const key = arrowKey(symbol);
        if (key === undefined) return false;
        const { entry, list } = this.#frame;
        const text = entry.actor.clutter_text;
        const selected = this.#view.selected;
        const icons = iconRow(found.parts, this.#columns);
        const outcome = onArrow(key, {
            selected,
            count: this.#view.count,
            icons,
            left: found.items.findIndex((item) => item.id === this.#choice.leftIcon),
            rtl: list.get_text_direction() === Clutter.TextDirection.RTL,
            free: arrowsFree({
                text: entry.text,
                cursor: text.cursor_position,
                selected: text.get_selection(),
                modifier: modifierHeld(),
            }),
        });
        if (outcome.kind === 'entry') return false;
        this.#moveTo(outcome.selected, found);
        return true;
    }

    /** Runs Page Up (-1) or Page Down (1); `found` is null in the action list. */
    page(step: -1 | 1, found: SearchResults | null): void {
        this.#moveTo(this.#view.pageTarget(step), found);
    }

    // A key that leaves the icons remembers which one, for Up to return to.
    #moveTo(next: number, found: SearchResults | null): void {
        const selected = this.#view.selected;
        if (found !== null) {
            const icons = iconRow(found.parts, this.#columns);
            const id = found.items[selected]?.id;
            if (id !== undefined && isIcon(icons, selected) && !isIcon(icons, next))
                this.#choice.leaveIcon(id);
        }
        this.#choice.make();
        this.#view.select(next);
    }

    /** A motion over the list, which selects the result under the pointer (section 5.6). */
    hover(event: Clutter.Event, found: SearchResults): void {
        const before = this.#view.selected;
        if (!this.#view.onPointerMotion(event)) return;
        this.#choice.make();
        // After the mouse brought you to a card, Up goes to the first icon.
        const icons = iconRow(found.parts, this.#columns);
        if (isIcon(icons, before) && !isIcon(icons, this.#view.selected)) this.#choice.forgetIcon();
    }

    /** The last icon's index when a shorter row dropped the icon `id`, else null. */
    droppedBy(id: string | null, before: SearchResults, after: SearchResults): number | null {
        const last = iconAfterRefit(id, before, after);
        if (last !== null) this.#dropped = true;
        return last;
    }

    /** An action list opens, whose result is listed. */
    showingActions(): void {
        this.#dropped = false;
    }

    /** The row to select when the action list of the result `id` closes. */
    backFromActions(id: string | null, found: SearchResults): number {
        const icons = iconRow(found.parts, this.#columns);
        const gone = !found.items.some((item) => item.id === id);
        if (gone && this.#dropped && icons !== null) return icons.start + icons.count - 1;
        return selectionIn(id, found);
    }
}
