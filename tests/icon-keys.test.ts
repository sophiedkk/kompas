import { describe, expect, it } from 'vitest';

import {
    type ArrowKey,
    type ArrowState,
    arrowsFree,
    iconAfterRefit,
    iconRow,
    isIcon,
    onArrow,
} from '../src/lib/icon-keys.js';
import type { Position } from '../src/lib/merge.js';

type Kind = Position['kind'];

/** Parts of the given kinds and sizes, with ids `<kind><n>`. */
function listed(...parts: [Kind, number][]) {
    const made = parts.map(([kind, size]) => ({
        kind,
        items: Array.from({ length: size }, (_, index) => ({ id: `${kind}${String(index)}` })),
    }));
    return { parts: made, items: made.flatMap((part) => part.items) };
}

// One answer (0), four icons (1 to 4) and two card results (5 and 6).
const ONE_LINE = { start: 1, count: 4, columns: 4 };
// Seven icons on lines of three (0 to 6) and two card results (7 and 8).
const WRAPPED = { start: 0, count: 7, columns: 3 };

function state(selected: number, over: Partial<ArrowState> = {}): ArrowState {
    return { selected, count: 7, icons: ONE_LINE, left: -1, rtl: false, free: true, ...over };
}

function wrapped(selected: number, over: Partial<ArrowState> = {}): ArrowState {
    return state(selected, { count: 9, icons: WRAPPED, ...over });
}

/** The selected index after `key`, or 'entry' when the key moves the text cursor. */
function after(key: ArrowKey, at: ArrowState): number | 'entry' {
    const outcome = onArrow(key, at);
    return outcome.kind === 'move' ? outcome.selected : 'entry';
}

describe('iconRow', () => {
    it('starts after the parts above the icons', () => {
        expect(iconRow(listed(['first', 1], ['row', 4], ['card', 2]).parts, 4)).toEqual(ONE_LINE);
    });

    it('is null without a row part', () => {
        expect(iconRow(listed(['card', 2], ['last', 1]).parts, 4)).toBeNull();
    });
});

describe('isIcon', () => {
    it.each([
        [0, false],
        [1, true],
        [4, true],
        [5, false],
        [-1, false],
    ])('judges index %i', (index, icon) => {
        expect(isIcon(ONE_LINE, index)).toBe(icon);
    });

    it('finds none without a row', () => {
        expect(isIcon(null, 0)).toBe(false);
    });
});

describe('arrowsFree', () => {
    const entry = { text: 'abc', cursor: -1, selected: '', modifier: false };

    it.each([
        ['the cursor at -1', {}, true],
        ['the cursor after the last character', { cursor: 3 }, true],
        ['an empty entry', { text: '', cursor: 0 }, true],
        ['the cursor in characters, not UTF-16 units', { text: 'a😀', cursor: 2 }, true],
        ['the cursor inside the text', { cursor: 1 }, false],
        ['the cursor at the start', { cursor: 0 }, false],
        ['selected text', { selected: 'bc' }, false],
        ['a modifier held', { modifier: true }, false],
    ])('judges %s', (_name, over, free) => {
        expect(arrowsFree({ ...entry, ...over })).toBe(free);
    });
});

describe('onArrow left and right', () => {
    it('moves to the next icon', () => {
        expect(after('right', state(1))).toBe(2);
    });

    it('stays on the last icon', () => {
        expect(after('right', state(4))).toBe(4);
    });

    it('moves to the previous icon', () => {
        expect(after('left', state(3))).toBe(2);
    });

    it('moves the text cursor with Left on the first icon', () => {
        expect(after('left', state(1))).toBe('entry');
    });

    it('swaps right to left: Left goes on', () => {
        expect(after('left', state(1, { rtl: true }))).toBe(2);
    });

    it('swaps right to left: Right goes back', () => {
        expect(after('right', state(2, { rtl: true }))).toBe(1);
    });

    it('moves the text cursor right to left with Right on the first icon', () => {
        expect(after('right', state(1, { rtl: true }))).toBe('entry');
    });

    it.each(['left', 'right'] as const)(
        'leaves %s to the entry while the cursor is not free',
        (key) => {
            expect(after(key, state(2, { free: false }))).toBe('entry');
        },
    );

    it.each([0, 5, -1])('leaves Right to the entry off the icons, at %i', (selected) => {
        expect(after('right', state(selected))).toBe('entry');
    });

    it('leaves Right to the entry without icons', () => {
        expect(after('right', state(0, { icons: null }))).toBe('entry');
    });

    it('goes from one line of icons on to the next', () => {
        expect(after('right', wrapped(2))).toBe(3);
    });
});

describe('onArrow down', () => {
    it('goes from an icon to the first result below the icons', () => {
        expect(after('down', state(3))).toBe(5);
    });

    it('does nothing on an icon without a result below', () => {
        expect(after('down', state(3, { count: 5 }))).toBe(3);
    });

    it('goes from the result above the icons to the first icon', () => {
        expect(after('down', state(0))).toBe(1);
    });

    it('goes to the next result in the cards', () => {
        expect(after('down', state(5))).toBe(6);
    });

    it('stops at the last result', () => {
        expect(after('down', state(6))).toBe(6);
    });

    it('selects the first result when none is selected', () => {
        expect(after('down', state(-1))).toBe(0);
    });

    it('goes to the icon below in the same column', () => {
        expect(after('down', wrapped(1))).toBe(4);
    });

    it('goes to the last icon of a shorter line', () => {
        expect(after('down', wrapped(5))).toBe(6);
    });

    it('goes from the last line of icons below the icons', () => {
        expect(after('down', wrapped(6))).toBe(7);
    });

    it('moves among the cards without icons', () => {
        expect(after('down', state(0, { icons: null }))).toBe(1);
    });
});

describe('onArrow up', () => {
    it('goes from an icon to the result above the icons', () => {
        expect(after('up', state(3))).toBe(0);
    });

    it('does nothing on an icon with nothing above', () => {
        expect(after('up', wrapped(2))).toBe(2);
    });

    it('returns from the first result below to the icon you left', () => {
        expect(after('up', state(5, { left: 3 }))).toBe(3);
    });

    it('returns to the first icon without one you left', () => {
        expect(after('up', state(5))).toBe(1);
    });

    it('returns to the first icon when the one you left is now off the row', () => {
        expect(after('up', state(5, { left: 6 }))).toBe(1);
    });

    it('goes to the previous result further down the cards', () => {
        expect(after('up', state(6, { left: 3 }))).toBe(5);
    });

    it('goes to the previous result above the icons', () => {
        const icons = { start: 2, count: 2, columns: 6 };
        expect(after('up', state(1, { icons }))).toBe(0);
    });

    it('goes to the icon above in the same column', () => {
        expect(after('up', wrapped(4))).toBe(1);
    });

    it('returns from the cards to an icon of any line', () => {
        expect(after('up', wrapped(7, { left: 4 }))).toBe(4);
    });
});

describe('iconAfterRefit', () => {
    const before = listed(['row', 4], ['card', 2]);
    const shorter = listed(['row', 3], ['card', 2]);

    it('selects the last icon when the selected one dropped out', () => {
        expect(iconAfterRefit('row3', before, shorter)).toBe(2);
    });

    it('counts the parts above the icons', () => {
        const moved = listed(['first', 1], ['row', 3]);
        expect(iconAfterRefit('row3', before, moved)).toBe(3);
    });

    it.each(['row0', 'card1', null])('leaves the selection of %s alone', (id) => {
        expect(iconAfterRefit(id, before, shorter)).toBeNull();
    });

    it('gives nothing when no row is left', () => {
        expect(iconAfterRefit('row3', before, listed(['card', 2]))).toBeNull();
    });
});
