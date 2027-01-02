// Checks for Page Up, Page Down, Ctrl+, and Ctrl+? in the popup, and for the entry's name
// (docs/architecture.md sections 5.2 and 5.6).

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { closeAfterDialog, dialogDrawn, focusedPrefsWindow, windowUndimmed, withStandInKeyboard } from './alias-checks.js';
import { MARK, copy, withHistory } from './clipboard-checks.js';
import {
    APP_ID,
    PREFS_LIMIT_MS,
    WEB_ID,
    assert,
    closePrefsWindows,
    findActor,
    findActors,
    isTile,
    listed,
    prefsWindows,
    searchFor,
    selectResult,
    selectedRow,
    sendKey,
    settings,
    tapKey,
    waitFor,
    waitForLayout,
    withKeyboard,
    withOpenPopup,
} from './helpers.js';
import { snippetId, withSnippets } from './snippet-checks.js';

const HISTORY_ID = 'command:clipboard-history';
const SNIPPETS = Array.from({ length: 20 }, (_item, index) => [
    `page-${index + 10}`,
    `Invented page note ${index + 10}`,
    `invented text ${index + 10}`,
]);

// Holds `modifiers` around one tap of `key`.
function tapWith(keyboard, modifiers, key) {
    for (const modifier of modifiers) sendKey(keyboard, modifier, Clutter.KeyState.PRESSED);
    tapKey(keyboard, key);
    for (const modifier of modifiers) sendKey(keyboard, modifier, Clutter.KeyState.RELEASED);
}

function selectedAmong(rows) {
    return rows.findIndex((row) => row.has_style_pseudo_class('selected'));
}

function assertInView(row) {
    const list = findActor('kompas-results').get_transformed_extents();
    const own = row.get_transformed_extents();
    const [top, bottom] = [own.get_y(), own.get_y() + own.get_height()];
    const [from, to] = [list.get_y(), list.get_y() + list.get_height()];
    assert(top >= from - 1 && bottom <= to + 1, `the row at ${top} to ${bottom} is outside the list at ${from} to ${to}`);
}

// Presses `key` until the selection is on row `end`, and returns the rows it stopped at. Each
// press moves towards `end`, shows the selected row, and one more at `end` stays there.
async function pageTo(keyboard, key, rows, end) {
    const stops = [selectedAmong(rows())];
    while (stops.at(-1) !== end) {
        const from = stops.at(-1);
        tapKey(keyboard, key);
        await waitFor(`the selection to leave row ${from}`, () => selectedAmong(rows()) !== from);
        const to = selectedAmong(rows());
        assert(Math.abs(end - to) < Math.abs(end - from), `from row ${from} the key went to row ${to}, away from ${end}`);
        assertInView(rows()[to]);
        stops.push(to);
        assert(stops.length <= rows().length, `the keys did not reach row ${end}: ${stops.join()}`);
    }
    tapKey(keyboard, key);
    // A key that follows shows that the one before it was handled.
    tapKey(keyboard, key);
    await waitFor(`row ${end} to stay selected`, () => selectedAmong(rows()) === end);
    return stops;
}

const results = () => findActors('kompas-row');

async function pageThroughList(keyboard) {
    const last = results().length - 1;
    for (const [down, up] of [
        [Clutter.KEY_Page_Down, Clutter.KEY_Page_Up],
        [Clutter.KEY_KP_Page_Down, Clutter.KEY_KP_Page_Up],
    ]) {
        const stops = await pageTo(keyboard, down, results, last);
        assert(stops[1] - stops[0] > 1 && stops.length > 2, `a page is not several rows of a longer list: ${stops.join()}`);
        const back = await pageTo(keyboard, up, results, 0);
        assert(back.length > 2, `one key went back the whole list: ${back.join()}`);
        assert(findActor('kompas-results').vadjustment.value <= 1, 'the top of the list is not shown');
    }
}

// Section 5.6: Page Up and Page Down, the keypad's too, move by what the list shows, stop at the
// first and last result and scroll to the selection. With a modifier they are the entry's.
async function pageResults() {
    await withSnippets(SNIPPETS, () =>
        withOpenPopup(async (target) => {
            await searchFor(target, ';', snippetId(SNIPPETS.at(-1)[0]));
            await waitForLayout(target, [...target.resultIds]);
            await withKeyboard(async (keyboard) => {
                await pageThroughList(keyboard);
                // A keyboard of its own for Alt, because one that sent Shift and Alt cannot settle. It
                // goes first: it settles with Shift, which a queued Shift of the other would show early.
                await withKeyboard(async (other) => tapWith(other, [Clutter.KEY_Alt_L], Clutter.KEY_Page_Down));
                for (const modifier of [Clutter.KEY_Shift_L, Clutter.KEY_Control_L, Clutter.KEY_Super_L])
                    tapWith(keyboard, [modifier], Clutter.KEY_Page_Down);
                tapKey(keyboard, Clutter.KEY_Down);
                await waitFor('row 1, one Down from the top', () => selectedRow() === 1);
                assert(findActor('kompas-entry').get_text() === ';', 'a page key changed the text');
            });
        }),
    );
}

// Section 5.6: from an icon a page goes on into the cards, back to the first icon, and Up still
// returns from the cards to the icon a page left.
async function pageIcons() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas', WEB_ID);
        await waitFor('every provider to answer', () => !target.searching);
        await waitForLayout(target, [...target.resultIds]);
        const icons = results().filter(isTile).length;
        assert(icons > 1 && results().length > icons, `${icons} icons of ${results().length}; ${listed(target)}`);
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Right);
            await waitFor('the second icon', () => selectedRow() === 1);
            tapKey(keyboard, Clutter.KEY_Page_Down);
            await waitFor('a page to leave the icons', () => selectedRow() >= icons);
            assertInView(results()[selectedRow()]);
            for (let step = 0; selectedRow() >= icons; step++) {
                assert(step < results().length, `Up did not reach the icons from row ${selectedRow()}`);
                const from = selectedRow();
                tapKey(keyboard, Clutter.KEY_Up);
                await waitFor(`Up to leave row ${from}`, () => selectedRow() !== from);
            }
            assert(selectedRow() === 1, `Up returned to icon ${selectedRow()}, not the one the page left`);
            await pageTo(keyboard, Clutter.KEY_Page_Down, results, results().length - 1);
            await pageTo(keyboard, Clutter.KEY_Page_Up, results, 0);
        });
    });
}

// Section 5.6: in the action list a page moves along the actions.
async function pageActions() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Test', APP_ID);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, APP_ID);
            tapKey(keyboard, Clutter.KEY_Tab);
            const actions = () => findActors('kompas-action-row');
            await waitFor('the action list', () => actions().length > 1);
            await waitFor('the actions to be laid out', () => actions().every((row) => row.has_allocation()));
            await pageTo(keyboard, Clutter.KEY_Page_Down, actions, actions().length - 1);
            await pageTo(keyboard, Clutter.KEY_Page_Up, actions, 0);
        });
    });
}

// Section 5.6: a page moves through the clipboard history.
async function pageClipboard() {
    await withHistory(async () => {
        for (let index = 10; index < 30; index++) await copy(`${MARK} page ${index}`);
        await withOpenPopup(async (target) => {
            await withKeyboard(async (keyboard) => {
                await searchFor(target, 'clipboard hist', HISTORY_ID);
                await selectResult(keyboard, target, HISTORY_ID);
                tapKey(keyboard, Clutter.KEY_Return);
                await waitFor('the history', () => results().length === 20 && selectedRow() === 0);
                await waitForLayout(target, [...target.resultIds]);
                await pageThroughList(keyboard);
            });
        });
    });
}

// Section 5.6: Ctrl+, closes the popup and opens the preferences, as the command does.
async function ctrlComma() {
    await closePrefsWindows();
    try {
        await withOpenPopup(async (target) => {
            await withKeyboard(async (keyboard) => {
                tapKey(keyboard, Clutter.KEY_comma);
                await waitFor('a bare comma to be typed', () => findActor('kompas-entry').get_text() === ',');
                tapWith(keyboard, [Clutter.KEY_Control_L, Clutter.KEY_Alt_L], Clutter.KEY_comma);
                tapKey(keyboard, Clutter.KEY_comma);
                await waitFor('Ctrl+Alt+, to leave the popup open', () => target.isOpen && findActor('kompas-entry').get_text() === ',,');
                // A request that opened no window, as section 10.10 describes.
                settings().set_value('prefs-request', new GLib.Variant('(sssx)', ['keys', '', '', Date.now()]));
                tapWith(keyboard, [Clutter.KEY_Control_L], Clutter.KEY_comma);
                await waitFor('the popup to close', () => !target.isOpen);
                const [kind] = settings().get_value('prefs-request').recursiveUnpack();
                assert(kind === '', `a request for ${kind} is left`);
            });
        });
        await waitFor('the preferences window', () => prefsWindows().length === 1, PREFS_LIMIT_MS);
        assert(!Main.overview.visible, 'the overview shows');
    } finally {
        await closePrefsWindows();
    }
}

// Section 5.6: Ctrl+? opens the preferences on the list of keys, also in a window that is open.
async function ctrlQuestion() {
    await closePrefsWindows();
    try {
        await withStandInKeyboard(async (keyboard) => {
            const press = () =>
                withOpenPopup(async (target) => {
                    tapWith(keyboard, [Clutter.KEY_Control_L], Clutter.KEY_question);
                    await waitFor('the popup to close', () => !target.isOpen);
                });
            await press();
            await waitFor('the preferences window', () => prefsWindows().length === 1, PREFS_LIMIT_MS);
            await focusedPrefsWindow();
            await dialogDrawn();
            await waitFor('the window to empty the request', () => settings().get_value('prefs-request').recursiveUnpack()[0] === '', PREFS_LIMIT_MS);
            // Escape closes the dialog, and the window stays.
            tapKey(keyboard, Clutter.KEY_Escape);
            await windowUndimmed();
            await press();
            await dialogDrawn();
            assert(prefsWindows().length === 1, `${prefsWindows().length} preferences windows`);
            await closeAfterDialog();
        });
    } finally {
        await closePrefsWindows();
    }
}

// Section 5.2: the focused text of the entry has a short name outside the clipboard view too.
async function entryName() {
    // The text's accessible is also an Atk.Action, which has a get_name of its own.
    const name = () => Atk.Object.prototype.get_name.call(findActor('kompas-entry').clutter_text.get_accessible());
    await withOpenPopup(async () => {
        assert(name() === 'Search', `the entry is named ${name()}`);
    });
    await withHistory(() =>
        withOpenPopup(async (target) => {
            await withKeyboard(async (keyboard) => {
                await searchFor(target, 'clipboard hist', HISTORY_ID);
                await selectResult(keyboard, target, HISTORY_ID);
                tapKey(keyboard, Clutter.KEY_Return);
                await waitFor('the name of the clipboard view', () => name() === 'Search clipboard history');
                tapKey(keyboard, Clutter.KEY_Escape);
                await waitFor('the name of the normal search', () => name() === 'Search');
            });
        }),
    );
}

export const pageChecks = [
    ['page-results', pageResults],
    ['page-icons', pageIcons],
    ['page-actions', pageActions],
    ['page-clipboard', pageClipboard],
    ['preferences-ctrl-comma', ctrlComma],
    ['preferences-ctrl-question', ctrlQuestion],
    ['entry-name', entryName],
];
