import type { Position } from './merge.js';
import { moveSelection } from './selection.js';

/** The arrow keys, the keypad's included. */
export type ArrowKey = 'up' | 'down' | 'left' | 'right';

/**
 * Where the icons of the row part stand in the flat list of results, and how many of them fit
 * on one line of icons (docs/architecture.md section 5.12).
 */
export interface IconRow {
    readonly start: number;
    readonly count: number;
    readonly columns: number;
}

/** What a list of parts holds, as far as the icons go. */
interface ListedParts {
    readonly items: readonly { readonly id: string }[];
    readonly parts: readonly {
        readonly kind: Position['kind'];
        readonly items: readonly unknown[];
    }[];
}

/** The icons among `parts`, on lines of `columns`, or null without a row part. */
export function iconRow(parts: ListedParts['parts'], columns: number): IconRow | null {
    let start = 0;
    for (const part of parts) {
        if (part.kind === 'row') return { start, count: part.items.length, columns };
        start += part.items.length;
    }
    return null;
}

export function isIcon(icons: IconRow | null, index: number): boolean {
    return icons !== null && index >= icons.start && index < icons.start + icons.count;
}

/**
 * Whether Left and Right are free to move along the icons: the text cursor at the end of
 * the text (-1 or its length in characters), no selected text and no modifier held.
 */
export function arrowsFree(entry: {
    readonly text: string;
    readonly cursor: number;
    /** The selected text, empty or null without a selection. */
    readonly selected: string | null;
    readonly modifier: boolean;
}): boolean {
    const atEnd = entry.cursor === -1 || entry.cursor === Array.from(entry.text).length;
    return atEnd && (entry.selected ?? '') === '' && !entry.modifier;
}

export interface ArrowState {
    /** The selected result, or -1. */
    readonly selected: number;
    /** How many results are listed. */
    readonly count: number;
    readonly icons: IconRow | null;
    /** The index of the icon you left, or -1. */
    readonly left: number;
    readonly rtl: boolean;
    /** What `arrowsFree` says of the entry. */
    readonly free: boolean;
}

/** `move` selects a result; `entry` leaves the key to the text cursor. */
export type ArrowOutcome =
    { readonly kind: 'move'; readonly selected: number } | { readonly kind: 'entry' };

const ENTRY: ArrowOutcome = { kind: 'entry' };

function move(selected: number): ArrowOutcome {
    return { kind: 'move', selected };
}

// Along the icons, mirrored right to left. Back from the first icon moves the text cursor.
function sideways(forward: boolean, state: ArrowState, icons: IconRow): ArrowOutcome {
    const { selected } = state;
    if (forward) return move(Math.min(selected + 1, icons.start + icons.count - 1));
    return selected === icons.start ? ENTRY : move(selected - 1);
}

// The icon below in the same column, or the last one of a shorter line; from the last line
// the first result below the icons, if there is one.
function downFromIcon(state: ArrowState, icons: IconRow): ArrowOutcome {
    const offset = state.selected - icons.start;
    const lines = Math.ceil(icons.count / icons.columns);
    if (Math.floor(offset / icons.columns) < lines - 1)
        return move(icons.start + Math.min(offset + icons.columns, icons.count - 1));
    const below = icons.start + icons.count;
    return move(below < state.count ? below : state.selected);
}

// The icon above, or from the first line the result above the icons, if there is one.
function upFromIcon(state: ArrowState, icons: IconRow): ArrowOutcome {
    const { selected } = state;
    if (selected - icons.start >= icons.columns) return move(selected - icons.columns);
    return move(icons.start > 0 ? icons.start - 1 : selected);
}

function vertical(key: 'up' | 'down', state: ArrowState): ArrowOutcome {
    const { selected, count, icons, left } = state;
    if (icons !== null && isIcon(icons, selected))
        return key === 'up' ? upFromIcon(state, icons) : downFromIcon(state, icons);
    // From the first result below the icons, back to the icon you left.
    if (key === 'up' && icons !== null && icons.count > 0 && selected === icons.start + icons.count)
        return move(isIcon(icons, left) ? left : icons.start);
    return move(moveSelection(selected, key === 'up' ? -1 : 1, count));
}

/**
 * What an arrow key does in the results (docs/architecture.md section 5.12). No
 * specification governs the keys: our own design; the overview moves right from its entry
 * only at the end of the text too (`_onKeyPress` in js/ui/searchController.js, tag 51.2).
 */
export function onArrow(key: ArrowKey, state: ArrowState): ArrowOutcome {
    if (key === 'up' || key === 'down') return vertical(key, state);
    const { icons } = state;
    if (!state.free || icons === null || !isIcon(icons, state.selected)) return ENTRY;
    return sideways((key === 'right') !== state.rtl, state, icons);
}

/**
 * The result to select when a shorter row of icons dropped the selected one: the last icon,
 * or null when `selectedId` was no icon or is still listed.
 */
export function iconAfterRefit(
    selectedId: string | null,
    before: ListedParts,
    after: ListedParts,
): number | null {
    const old = iconRow(before.parts, 1);
    const was = before.items.findIndex((item) => item.id === selectedId);
    if (!isIcon(old, was) || after.items.some((item) => item.id === selectedId)) return null;
    const icons = iconRow(after.parts, 1);
    return icons === null ? null : icons.start + icons.count - 1;
}
