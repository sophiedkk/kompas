// Checks for which row stays selected when late results arrive (docs/architecture.md section 8.1).
// The slow provider's group sorts above the fast one's (section 6.3).

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

import {
    FAST_PROVIDER,
    SLOW_PROVIDER,
    TALL_IDS,
    TALL_TERM,
    providerResultId,
    testProviders,
    withProviderQuery,
} from './fake-providers.js';
import {
    assert,
    findActor,
    findActors,
    hoverUntil,
    idle,
    listed,
    movePointer,
    rowFor,
    searchFor,
    selectedRow,
    settings,
    tapKey,
    waitFor,
    waitForLayout,
    withKeyboard,
    withPointer,
    withSetting,
} from './helpers.js';

const SLOW_ID = providerResultId(SLOW_PROVIDER, 'slow-one');
const FAST_IDS = TALL_IDS.map((id) => providerResultId(FAST_PROVIDER, id));

function scroll() {
    return findActor('kompas-results').vadjustment;
}

// Runs `body` with the fast group listed in a list short enough to scroll, while the slow
// provider still holds its answer. Its six rows leave room for the first three fast rows after
// the slow group lands, so keeping one of them selected needs no scroll.
async function withTallList(body) {
    await withSetting(settings(), 'list-rows', new GLib.Variant('u', 6), () =>
        withProviderQuery(TALL_TERM, async (target) => {
            await searchFor(target, TALL_TERM, FAST_IDS.at(-1));
            await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
            await waitForLayout(target, FAST_IDS);
            await waitFor('a list that scrolls', () => scroll().upper > scroll().page_size);
            assert(selectedRow() === 0 && target.resultIds[0] === FAST_IDS[0], `row ${selectedRow()}; ${listed(target)}`);
            await body(target);
        }),
    );
}

async function releaseSlow(target) {
    testProviders.slow.release();
    await waitFor(`${SLOW_ID} in the results`, () => target.resultIds.includes(SLOW_ID));
    assert(target.resultIds[0] === SLOW_ID, `the slow result is not on top: ${listed(target)}`);
    await waitForLayout(target, [SLOW_ID]);
    await idle();
}

// Releases the slow provider and fails unless `id` stays selected at the same scroll position.
async function assertStays(target, id) {
    const before = scroll().value;
    await releaseSlow(target);
    const selected = target.resultIds[selectedRow()];
    assert(selected === id, `${selected} is selected, not ${id}`);
    assert(scroll().value === before, `the list scrolled from ${before} to ${scroll().value}`);
}

async function pressKeys(keys, row) {
    await withKeyboard(async (keyboard) => {
        for (const key of keys) tapKey(keyboard, key);
        await waitFor(`row ${row} to be selected`, () => selectedRow() === row);
    });
    await idle();
}

// Section 8.1: a selection you did not move follows the top result, and the list shows the top.
async function selectionFollowsTop() {
    await withTallList(async (target) => {
        // Scrolled away without a selection key or a hover, as a scroll wheel does.
        scroll().value = scroll().upper - scroll().page_size;
        assert(scroll().value > 0, 'the list did not scroll');
        await releaseSlow(target);
        assert(selectedRow() === 0, `row ${selectedRow()} is selected; ${listed(target)}`);
        assert(scroll().value === 0, `the list is scrolled to ${scroll().value}`);
    });
}

// Section 8.1: after Down and Up, the chosen row stays selected and the list, scrolled down
// here, keeps its position.
async function selectionStaysAfterDown() {
    await withTallList(async (target) => {
        const [down, up] = [Clutter.KEY_Down, Clutter.KEY_Up];
        await pressKeys([down, down, down, down, down, up, up, up, up], 1);
        assert(scroll().value > 0, 'the list is not scrolled');
        await assertStays(target, FAST_IDS[1]);
    });
}

// Section 8.1: moving back to the first row is a choice too.
async function selectionStaysAfterDownUp() {
    await withTallList(async (target) => {
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select row 1', () => selectedRow() === 1);
            tapKey(keyboard, Clutter.KEY_Up);
            await waitFor('Up to select row 0', () => selectedRow() === 0);
        });
        await assertStays(target, FAST_IDS[0]);
    });
}

// Section 8.1: Up on the first row moves nothing and still chooses it.
async function selectionStaysAfterUpOnTop() {
    await withTallList(async (target) => {
        // withKeyboard settles with one more key, so Up was handled when it returns.
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Up);
        });
        await idle();
        await assertStays(target, FAST_IDS[0]);
    });
}

// Section 8.1, with section 5.6: a hover chooses the row.
async function selectionStaysAfterHover() {
    await withTallList(async (target) => {
        await withPointer(async (pointer) => {
            await hoverUntil(pointer, rowFor(target, FAST_IDS[2]), 'the hover to select row 2', () => selectedRow() === 2);
        });
        await assertStays(target, FAST_IDS[2]);
    });
}

// Section 8.1: a hover over the row Kompas selected chooses it.
async function selectionStaysAfterHoverOnTop() {
    await withTallList(async (target) => {
        const list = findActor('kompas-results-list');
        let motions = 0;
        // Connected after Kompas's handler, so a counted motion reached Kompas first.
        const id = list.connect('motion-event', () => {
            motions++;
            return Clutter.EVENT_PROPAGATE;
        });
        try {
            await withPointer(async (pointer) => {
                await movePointer(pointer, 0, 0);
                // Two motions, so the later one is well past the slop from where Kompas selected.
                await hoverUntil(pointer, rowFor(target, FAST_IDS[0]), 'two motions over the first row', () => motions > 1);
            });
        } finally {
            list.disconnect(id);
        }
        await assertStays(target, FAST_IDS[0]);
    });
}

// Section 8.1: a new query starts over.
async function selectionNewQueryStartsOver() {
    await withProviderQuery('kompasprobe', async (target) => {
        await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-two'));
        await pressKeys([Clutter.KEY_Down], 1);
        const calls = testProviders.slow.calls.length;
        await searchFor(target, TALL_TERM, FAST_IDS.at(-1));
        await waitFor('the slow provider to hold the new query', () => testProviders.slow.calls.length > calls);
        await releaseSlow(target);
        assert(selectedRow() === 0, `row ${selectedRow()} is selected; ${listed(target)}`);
    });
}

// Section 8.1, with section 7.1: returning from the action list keeps the result you saw.
async function selectionStaysAfterActions() {
    await withTallList(async (target) => {
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Tab);
            await waitFor('the action list', () => findActors('kompas-action-header').length === 1);
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('the results', () => findActors('kompas-action-header').length === 0);
        });
        await waitForLayout(target, FAST_IDS);
        await assertStays(target, FAST_IDS[0]);
    });
}

export const selectionChecks = [
    ['selection-follows-top', selectionFollowsTop],
    ['selection-stays-after-down', selectionStaysAfterDown],
    ['selection-stays-after-down-up', selectionStaysAfterDownUp],
    ['selection-stays-after-up-on-top', selectionStaysAfterUpOnTop],
    ['selection-stays-after-hover', selectionStaysAfterHover],
    ['selection-stays-after-hover-on-top', selectionStaysAfterHoverOnTop],
    ['selection-new-query-starts-over', selectionNewQueryStartsOver],
    ['selection-stays-after-actions', selectionStaysAfterActions],
];
