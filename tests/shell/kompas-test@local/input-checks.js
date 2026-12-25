// Checks for app search, the keyboard and the pointer, and errors from a source or an action
// (docs/architecture.md sections 4.7, 5 and 6.1).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { FAST_PROVIDER, providerResultId, withProviderQuery } from './fake-providers.js';
import {
    APP_ID,
    HIDDEN_ID,
    LAUNCH_ID,
    LAUNCH_MARKER,
    THROW_MARKER,
    assert,
    click,
    WEB_ID,
    describe,
    findActor,
    firstRow,
    hoverUntil,
    idle,
    kompas,
    kompasLogLines,
    listed,
    modifiers,
    moveToCentre,
    movePointer,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    sendButton,
    tapKey,
    waitFor,
    withEmptyState,
    withKeyboard,
    withOpenPopup,
    withPointer,
} from './helpers.js';

// Section 6.1.
async function appSearch() {
    await withOpenPopup(async (target) => {
        try {
            target.setQuery('Kompas Test');
            await waitFor(`${APP_ID} first in the results`, () => target.resultIds[0] === APP_ID);
        } catch (error) {
            throw new Error(`${describe(error)}; results: [${[...target.resultIds].join(', ')}]`);
        }
    });
}

// Section 6.1: the test app's GenericName, a word in no other field, finds it.
async function appGenericName() {
    await withOpenPopup(async (target) => {
        target.setQuery('orrery');
        await waitFor(`${APP_ID} first for its generic name`, () => target.resultIds[0] === APP_ID);
    });
}

// Section 5.6: a click on a row runs its default action and closes the popup.
async function launchApp() {
    assert(!GLib.file_test(LAUNCH_MARKER, GLib.FileTest.EXISTS), 'the launch marker exists before the launch');
    await withOpenPopup(async (target) => {
        target.setQuery('Kompas Launch');
        await waitFor(`${LAUNCH_ID} first in the results`, () => target.resultIds[0] === LAUNCH_ID);
        const row = firstRow();
        assert(row, 'no kompas-row actor for the first result');
        row.emit('clicked', 1);
        assert(!target.isOpen, 'popup is still open after activating a result');
    });
    await waitFor('the launched app to create its marker file', () => GLib.file_test(LAUNCH_MARKER, GLib.FileTest.EXISTS));
    // enter-activates launches the same app, so each check starts without the marker.
    Gio.File.new_for_path(LAUNCH_MARKER).delete(null);
}

// Section 6.1: should_show() drops a NoDisplay=true app.
async function hiddenApp() {
    await withOpenPopup(async (target) => {
        target.setQuery('Kompas');
        await waitFor(`${APP_ID} in the results`, () => target.resultIds.includes(APP_ID));
        assert(!target.resultIds.includes(HIDDEN_ID), `${HIDDEN_ID} (NoDisplay=true) is in the results`);
    });
}

// Section 5.6.
async function keyboardNavigation() {
    await withOpenPopup(async (target) => {
        await withKeyboard(async (keyboard) => {
            target.setQuery('Kompas');
            await waitFor('two results', () => target.resultIds.includes(APP_ID) && target.resultIds.includes(LAUNCH_ID));
            assert(selectedRow() === 0, `row ${selectedRow()} is selected after a search, expected 0`);
            tapKey(keyboard, Clutter.KEY_Right);
            await waitFor('Right to select row 1', () => selectedRow() === 1);
            tapKey(keyboard, Clutter.KEY_Left);
            await waitFor('Left to select row 0', () => selectedRow() === 0);
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('Escape to close the popup', () => !target.isOpen);
        });
    });
}

// Section 5.6.
async function enterActivates() {
    const marker = Gio.File.new_for_path(LAUNCH_MARKER);
    if (marker.query_exists(null)) marker.delete(null);
    await withOpenPopup(async (target) => {
        await withKeyboard(async (keyboard) => {
            target.setQuery('Kompas Launch');
            await waitFor(`${LAUNCH_ID} first in the results`, () => target.resultIds[0] === LAUNCH_ID);
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('Enter to close the popup', () => !target.isOpen);
            await waitFor('the launched app to create its marker file', () => marker.query_exists(null));
        });
    });
    // launch-app requires that no check left the marker behind.
    marker.delete(null);
}

function contains(rect, x, y) {
    return x >= rect.get_x() && x < rect.get_x() + rect.get_width() && y >= rect.get_y() && y < rect.get_y() + rect.get_height();
}

// Section 5.5. The press inside lands below the entry, where the recent picks would put a row.
async function clickOutside() {
    await withEmptyState('nothing', () => withOpenPopup(clickOutsideBox));
}

async function clickOutsideBox(target) {
    const root = findActor('kompas-popup');
    let presses = 0;
    const id = root.connect('captured-event', (_actor, event) => {
        if (event.type() === Clutter.EventType.BUTTON_PRESS) presses++;
        return Clutter.EVENT_PROPAGATE;
    });
    try {
        await withPointer(async (pointer) => {
            const boxActor = findActor('kompas-box');
            const entryActor = findActor('kompas-entry');
            await waitFor('the box to be allocated', () => boxActor.has_allocation() && entryActor.has_allocation());
            const box = boxActor.get_transformed_extents();
            const entry = entryActor.get_transformed_extents();
            // The box padding below the entry, so the press reaches the root's own handler.
            const insideX = Math.floor(entry.get_x() + entry.get_width() / 2);
            const insideY = Math.floor((entry.get_y() + entry.get_height() + box.get_y() + box.get_height()) / 2);
            assert(contains(box, insideX, insideY) && !contains(entry, insideX, insideY), 'no box padding below the entry');
            await movePointer(pointer, insideX, insideY);
            click(pointer);
            await waitFor('the press inside to arrive', () => presses === 1);
            await waitFor('the button to be up', () => !(modifiers() & Clutter.ModifierType.BUTTON1_MASK));
            await idle();
            assert(target.isOpen, 'a press inside the box closed the popup');

            const outsideY = Math.floor(box.get_y() + box.get_height() + 40);
            assert(outsideY < Main.layoutManager.primaryMonitor.height, 'no room below the box');
            await movePointer(pointer, insideX, outsideY);
            sendButton(pointer, Clutter.ButtonState.PRESSED);
            await waitFor('a press outside the box to close the popup', () => !target.isOpen);
            sendButton(pointer, Clutter.ButtonState.RELEASED);
        });
    } finally {
        root.disconnect(id);
    }
}

// The list is list-rows units high, 8 by default, and a row takes less than a unit.
const MAX_ROWS = 8;

// Section 5.2: the list's max-height fits the default number of rows.
async function eightRowsFit() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Test', APP_ID);
        const row = rowFor(target, WEB_ID);
        await waitFor('the row to be laid out', () => row.has_allocation());
        const maxHeight = findActor('kompas-results').get_theme_node().get_max_height();
        assert(maxHeight > 0, `kompas-results has no max-height: ${maxHeight}`);
        assert(MAX_ROWS * row.height <= maxHeight + 0.5, `${MAX_ROWS} rows of ${row.height} px exceed the list's max-height of ${maxHeight} px`);
    });
}

// The extension system imports extension.js by its file URI (_callExtensionInit in
// js/ui/extensionSystem.js, tag 51.2), and GJS keeps one module per URI, so this is the
// class Kompas uses. A check patches its prototype and restores it in `finally`.
async function withPatchedAppSearch(search, body) {
    const { AppSource } = await import(`${kompas().dir.get_uri()}/sources/apps.js`);
    const original = AppSource.prototype.search;
    AppSource.prototype.search = function (query, limit) {
        return search.call(this, original, query, limit);
    };
    try {
        await body();
    } finally {
        AppSource.prototype.search = original;
    }
}

// The same for the answer of the app source, which carries the results the engine lists.
async function withPatchedAppAnswer(answer, body) {
    const { AppSource } = await import(`${kompas().dir.get_uri()}/sources/apps.js`);
    const original = AppSource.prototype.answer;
    AppSource.prototype.answer = function () {
        return answer.call(this, original);
    };
    try {
        await body();
    } finally {
        AppSource.prototype.answer = original;
    }
}

// Section 4.7. One source throws: Kompas logs it by name, without the typed text or the
// message, and the provider results still show.
async function sourceThrows() {
    const before = kompasLogLines('apps search failed');
    await withPatchedAppSearch(
        () => {
            throw new Error(`${THROW_MARKER}: kompasprobe`);
        },
        () =>
            withProviderQuery('kompasprobe', async (target) => {
                await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-one'));
                await waitFor('a Kompas log line for the apps search', () => kompasLogLines('apps search failed') > before);
                assert(kompasLogLines('kompasprobe') === 0, 'a Kompas log line carries the typed text');
                assert(kompasLogLines(THROW_MARKER) === 0, 'a Kompas log line carries the error message');
            }),
    );
}

// Section 4.7. Enter on a result whose activate() throws closes the popup and logs the result id.
async function activateThrows() {
    const failure = `activating ${APP_ID} failed`;
    const before = kompasLogLines(failure);
    await withPatchedAppAnswer(
        function (original) {
            const answer = original.call(this);
            return {
                ...answer,
                results: answer.results.map(({ item, at }) => ({
                    at,
                    item: {
                        ...item,
                        activate() {
                            throw new Error(`${THROW_MARKER}: Kompas Test`);
                        },
                    },
                })),
            };
        },
        () =>
            withOpenPopup(async (target) => {
                await searchFor(target, 'Kompas Test', APP_ID);
                await withKeyboard(async (keyboard) => {
                    await selectResult(keyboard, target, APP_ID);
                    tapKey(keyboard, Clutter.KEY_Return);
                    await waitFor('Enter to close the popup', () => !target.isOpen);
                });
                await waitFor(`a Kompas log line for ${APP_ID}`, () => kompasLogLines(failure) > before);
                assert(kompasLogLines('Kompas Test') === 0, 'a Kompas log line carries the typed text');
                assert(kompasLogLines(THROW_MARKER) === 0, 'a Kompas log line carries the error message');
            }),
    );
}

// A late provider group selects again and moves the hover anchor to the pointer, which can
// swallow a motion still queued; the hover checks start once every provider answered.
async function waitForProviders(target) {
    await waitFor('every provider to answer', () => !target.searching);
}

// Clutter compresses queued motion events (_clutter_stage_process_queued_events, Mutter 51.2),
// so two moves in a row can arrive as one; each hover waits for its own row to be selected.
async function hoverRow(pointer, target, index) {
    await moveToCentre(pointer, rowFor(target, target.resultIds[index]));
    await waitFor(`the hovered row ${index} to be selected`, () => selectedRow() === index);
}

function rowUnderPointer(target, x, y) {
    const actor = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
    return target.resultIds.findIndex((id) => rowFor(target, id).contains(actor));
}

// Section 5.6: moving the pointer onto a row selects it without scrolling the list.
async function hoverSelectsRow() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas', APP_ID);
        await waitForProviders(target);
        assert(target.resultIds.length > 3, listed(target));
        const scroll = findActor('kompas-results').vadjustment;
        const before = scroll.value;
        await withPointer(async (pointer) => {
            // The pointer may rest on row 2 from an earlier check, so it moves there from row 1.
            for (const index of [1, 2]) {
                const row = rowFor(target, target.resultIds[index]);
                await hoverUntil(pointer, row, `the hovered row ${index} to be selected`, () => selectedRow() === index);
            }
        });
        assert(scroll.value === before, `a hover scrolled the list from ${before} to ${scroll.value}`);
    });
}

// Section 5.6: only pointer motion selects. The keyboard moves the selection away from a still
// pointer, and a new query's rows laid out under it select their first row (section 8.1).
async function hoverNeedsMotion() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas', APP_ID);
        await waitForProviders(target);
        await withPointer(async (pointer) => {
            const row = rowFor(target, target.resultIds[2]);
            await hoverRow(pointer, target, 1);
            await hoverRow(pointer, target, 2);
            const extents = row.get_transformed_extents();
            const [x, y] = [extents.get_x() + extents.get_width() / 2, extents.get_y() + extents.get_height() / 2];
            await withKeyboard(async (keyboard) => {
                tapKey(keyboard, Clutter.KEY_Right);
                await waitFor('Right to select the next tile', () => selectedRow() === 3);
            });
            const old = rowFor(target, target.resultIds[2]);
            await idle();
            assert(selectedRow() === 3, `row ${selectedRow()} is selected after Right under a still pointer`);
            // "Kompas P" lists other rows, so new row actors come to lie under the still pointer.
            target.setQuery('Kompas P');
            await waitFor('new rows for "Kompas P"', () => !target.resultIds.includes(APP_ID) && target.resultIds.length > 2);
            await waitForProviders(target);
            await idle();
            await idle();
            const under = rowUnderPointer(target, x, y);
            assert(under !== -1 && rowFor(target, target.resultIds[under]) !== old, `no new row under the pointer; ${listed(target)}`);
            assert(under !== 0, 'the check needs another row under the pointer than the first');
            assert(selectedRow() === 0, `row ${selectedRow()} is selected after new rows came under the pointer, expected the first`);
        });
    });
}

export const inputChecks = [
    ['app-search', appSearch],
    ['app-generic-name', appGenericName],
    ['launch-app', launchApp],
    ['hidden-app', hiddenApp],
    ['keyboard-navigation', keyboardNavigation],
    ['hover-selects-row', hoverSelectsRow],
    ['hover-needs-motion', hoverNeedsMotion],
    ['enter-activates', enterActivates],
    ['click-outside', clickOutside],
    ['eight-rows-fit', eightRowsFit],
    ['source-throws', sourceThrows],
    ['activate-throws', activateThrows],
];
