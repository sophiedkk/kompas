import { describe, expect, it } from 'vitest';

import {
    groupHeaders,
    keepSelection,
    moveSelection,
    QueryChoice,
    selectionIn,
    unchangedPrefix,
} from '../src/lib/selection.js';

describe('moveSelection', () => {
    it('moves down one row', () => {
        expect(moveSelection(0, 1, 3)).toBe(1);
    });

    it('moves up one row', () => {
        expect(moveSelection(2, -1, 3)).toBe(1);
    });

    it('stops at the last row', () => {
        expect(moveSelection(2, 1, 3)).toBe(2);
    });

    it('stops at the first row', () => {
        expect(moveSelection(0, -1, 3)).toBe(0);
    });

    it('returns -1 for an empty list', () => {
        expect(moveSelection(0, 1, 0)).toBe(-1);
    });

    it('moves to the first row from no selection', () => {
        expect(moveSelection(-1, 1, 3)).toBe(0);
    });

    it('clamps a selection beyond a shrunken list', () => {
        expect(moveSelection(7, 0, 3)).toBe(2);
    });
});

describe('keepSelection', () => {
    it('keeps the selected result when it is still listed', () => {
        expect(keepSelection('b', ['x', 'a', 'b'])).toBe(2);
    });

    it('selects the first row when the selected result is gone', () => {
        expect(keepSelection('gone', ['a', 'b'])).toBe(0);
    });

    it('selects the first row when nothing was selected', () => {
        expect(keepSelection(null, ['a', 'b'])).toBe(0);
    });

    it('selects nothing in an empty list', () => {
        expect(keepSelection('a', [])).toBe(-1);
    });
});

// Section 10.3: the rows after `matched` are only offered, such as the web search row.
describe('selectionIn', () => {
    const listed = (matched: number, ...ids: string[]) => ({
        items: ids.map((id) => ({ id })),
        matched,
    });

    it('selects the first result, not the offered row', () => {
        expect(selectionIn(null, listed(2, 'a', 'b', 'web'))).toBe(0);
    });

    it('selects nothing when only the offered row is listed', () => {
        expect(selectionIn(null, listed(0, 'web'))).toBe(-1);
    });

    it('selects a late result when nothing was selected', () => {
        expect(selectionIn(null, listed(1, 'late', 'web'))).toBe(0);
    });

    it('keeps the offered row you selected when a late result arrives', () => {
        expect(selectionIn('web', listed(1, 'late', 'web'))).toBe(1);
    });

    it('selects nothing when the selected result is gone and only the offered row is left', () => {
        expect(selectionIn('gone', listed(0, 'web'))).toBe(-1);
    });

    it('selects nothing in an empty list', () => {
        expect(selectionIn(null, listed(0))).toBe(-1);
    });
});

// Section 8.1: what a list change selects, before and after you move the selection.
describe('QueryChoice', () => {
    const found = (...ids: string[]) => ({
        items: ids.map((id) => ({ id })),
        matched: ids.filter((id) => id !== 'web').length,
    });
    const chosen = () => {
        const choice = new QueryChoice();
        choice.make();
        return choice;
    };

    it('selects a late result that lands on top until you choose', () => {
        const next = new QueryChoice().afterChange('b', 0, found('late', 'b', 'web'));
        expect(next.selected).toBe(0);
    });

    it('shows the top of the list until you choose', () => {
        const next = new QueryChoice().afterChange('b', 40, found('late', 'b', 'web'));
        expect(next.scroll).toBe(0);
    });

    it('keeps the row you chose when a late result lands above it', () => {
        expect(chosen().afterChange('b', 0, found('late', 'a', 'b')).selected).toBe(2);
    });

    it('keeps the row you chose when it was the first one', () => {
        expect(chosen().afterChange('a', 0, found('late', 'a')).selected).toBe(1);
    });

    it('keeps the scroll position after you choose', () => {
        expect(chosen().afterChange('b', 40, found('late', 'b')).scroll).toBe(40);
    });

    it('selects the first result when the row you chose is gone', () => {
        expect(chosen().afterChange('gone', 0, found('a', 'b')).selected).toBe(0);
    });

    it('starts over for a new query', () => {
        const choice = chosen();
        choice.reset();
        expect(choice.afterChange('b', 40, found('late', 'b'))).toEqual({ selected: 0, scroll: 0 });
    });

    it('never selects the web search row itself', () => {
        const next = new QueryChoice().afterChange('web', 0, found('web'));
        expect(next.selected).toBe(-1);
    });

    it('selects a late result above the web search row', () => {
        expect(new QueryChoice().afterChange(null, 0, found('late', 'web')).selected).toBe(0);
    });

    it('keeps the web search row you chose', () => {
        expect(chosen().afterChange('web', 0, found('late', 'web')).selected).toBe(1);
    });
});

describe('unchangedPrefix', () => {
    const a = { id: 'a' };
    const b = { id: 'b' };
    const c = { id: 'c' };

    it('counts the leading entries both lists share', () => {
        expect(unchangedPrefix([a, b], [a, b, c])).toBe(2);
    });

    it('stops at the first entry that differs', () => {
        expect(unchangedPrefix([a, b, c], [a, c, b])).toBe(1);
    });

    it('compares by identity, not by content', () => {
        expect(unchangedPrefix([a], [{ id: 'a' }])).toBe(0);
    });

    it('is 0 when either list is empty', () => {
        expect(unchangedPrefix([], [a])).toBe(0);
        expect(unchangedPrefix([a], [])).toBe(0);
    });

    it('is the shorter length when one list starts the other', () => {
        expect(unchangedPrefix([a, b, c], [a, b])).toBe(2);
    });
});

describe('groupHeaders', () => {
    const notes = { id: 'local.invented.Notes.desktop', name: 'Invented Notes' };
    const atlas = { id: 'local.invented.Atlas.desktop', name: 'Invented Atlas' };
    const twin = { id: 'local.invented.Twin.desktop', name: 'Invented Notes' };

    it('gives rows without a group no header', () => {
        expect(groupHeaders([null, null])).toEqual([null, null]);
    });

    it('puts a header on the first row of a group after the local rows', () => {
        expect(groupHeaders([null, notes, notes])).toEqual([null, 'Invented Notes', null]);
    });

    it('puts a header on the first row when a group comes first', () => {
        expect(groupHeaders([atlas, notes])).toEqual(['Invented Atlas', 'Invented Notes']);
    });

    it('tells two groups of the same name apart by id', () => {
        expect(groupHeaders([notes, twin])).toEqual(['Invented Notes', 'Invented Notes']);
    });

    it('gives an empty list no headers', () => {
        expect(groupHeaders([])).toEqual([]);
    });
});
