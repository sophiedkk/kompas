// Checks for the row of icons that holds apps and commands (docs/architecture.md section 5.12).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { withMixedResults } from './card-checks.js';
import { testProviders, withProviderQuery } from './fake-providers.js';
import {
    APP_ID,
    LAUNCH_ID,
    WEB_ID,
    WINDOW_APP_ID,
    accessibleParts,
    assert,
    childNamed,
    click,
    findActor,
    findActors,
    idle,
    isTile,
    listed,
    moveToCentre,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    sendButton,
    sendKey,
    settings,
    tapKey,
    waitFor,
    waitForLayout,
    withEmptyState,
    withKeyboard,
    withOpenPopup,
    withPointer,
    withSetting,
} from './helpers.js';

// Every test app that shows, more than a row holds.
const APPS = [
    APP_ID,
    LAUNCH_ID,
    'kompas-dark-app.desktop',
    'kompas-settings-app.desktop',
    WINDOW_APP_ID,
    'local.kompas.PasteEntry.desktop',
    'local.kompas.PasteTerminal.desktop',
];

function extents(actor) {
    const rect = actor.get_transformed_extents();
    const [x, y, width, height] = [rect.get_x(), rect.get_y(), rect.get_width(), rect.get_height()];
    return { x, y, width, height, right: x + width, bottom: y + height };
}

function tiles() {
    return findActors('kompas-row').filter(isTile);
}

function entryText() {
    return findActor('kompas-entry').clutter_text;
}

// Lists more apps for "Kompas" than one row holds, and waits for the tiles' layout.
async function searchApps(target) {
    await searchFor(target, 'Kompas', WEB_ID);
    await waitFor('every provider to answer', () => !target.searching);
    await waitForLayout(target, [...target.resultIds]);
}

function selects(index, target) {
    return waitFor(`tile ${index} to be selected, not ${selectedRow()}; ${listed(target)}`, () => selectedRow() === index);
}

// Holds `modifier` around one tap of `key`.
function tapWith(keyboard, modifier, key) {
    sendKey(keyboard, modifier, Clutter.KeyState.PRESSED);
    tapKey(keyboard, key);
    sendKey(keyboard, modifier, Clutter.KeyState.RELEASED);
}

// The row is one centred line of tiles of one width inside the list.
function assertOneLine(count) {
    const row = tiles();
    assert(row.length === count, `${row.length} tiles, expected ${count}`);
    const boxes = row.map(extents);
    const grid = row[0].get_parent();
    const list = extents(findActor('kompas-results-list'));
    const wanted = grid.get_theme_node().get_length('-kompas-tile-width');
    for (const box of boxes) {
        assert(Math.abs(box.y - boxes[0].y) <= 0.5, `a tile stands at y ${box.y}, the first at ${boxes[0].y}`);
        assert(Math.abs(box.width - wanted) <= 1, `a tile is ${box.width} px wide, expected ${wanted}`);
        assert(box.x >= list.x - 0.5 && box.right <= list.right + 0.5, `a tile at ${box.x}-${box.right} leaves the list ${list.x}-${list.right}`);
    }
    const before = Math.min(...boxes.map((box) => box.x)) - list.x;
    const after = list.right - Math.max(...boxes.map((box) => box.right));
    assert(Math.abs(before - after) <= 2, `the row has ${before} px before it and ${after} px after it`);
}

// Section 5.12: apps stand in one centred row of at most six tiles, in the order of the
// results, with the first one selected.
async function tilesRow() {
    await withOpenPopup(async (target) => {
        await searchApps(target);
        assertOneLine(6);
        assert(selectedRow() === 0, `row ${selectedRow()} is selected at the start`);
        const names = tiles().map((tile) => childNamed(tile, 'kompas-row-name').text);
        const xs = tiles().map((tile) => extents(tile).x);
        assert(xs.every((x, at) => at === 0 || x > xs[at - 1]), `the tiles stand at ${xs}: ${names.join(', ')}`);
        assert(target.resultIds.slice(0, 6).every((id, at) => rowFor(target, id) === tiles()[at]), listed(target));
    });
}

// Section 5.12: a long name wraps to at most three lines, centred, so apps whose names start alike
// can be told apart.
async function tilesLongName() {
    await withOpenPopup(async (target) => {
        // One tile, so no other name sets the row's height.
        await searchFor(target, 'Darkroom', 'kompas-dark-app.desktop');
        await waitForLayout(target, ['kompas-dark-app.desktop']);
        assert(tiles().length === 1, `${tiles().length} tiles, expected one`);
        const name = childNamed(tiles()[0], 'kompas-row-name');
        const lines = () => name.clutter_text.get_layout().get_line_count();
        name.text = 'Quokka';
        await waitFor('a short name on one line', () => name.has_allocation() && lines() === 1);
        const tile = tiles()[0].get_height();
        name.text = 'Quokkaoffice Writer';
        await waitFor('a longer name on two lines', () => name.has_allocation() && lines() === 2);
        assert(!name.clutter_text.get_layout().is_ellipsized(), 'a name of two lines is cut off');
        name.text = 'Quokkaoffice Harbour Writer';
        await waitFor('a name of three lines', () => name.has_allocation() && lines() === 3);
        assert(!name.clutter_text.get_layout().is_ellipsized(), 'a name of three lines is cut off');
        name.text = 'Invented harbour committee of the quokka lanterns '.repeat(2);
        await waitFor('a very long name to be cut off', () => name.has_allocation() && name.clutter_text.get_layout().is_ellipsized());
        assert(lines() === 3, `the name takes ${lines()} lines`);
        const [box, layout] = [extents(tiles()[0]), name.clutter_text.get_layout().get_pixel_size()];
        assert(box.height > tile, 'the tile does not grow for a second line');
        assert(layout[1] <= name.get_height() + 1, `three lines of ${layout[1]} px in ${name.get_height()} px`);
        assert(extents(name).bottom <= box.bottom, 'the name leaves its tile');
    });
}

// Section 5.12: Right and Left move along the icons only while the text cursor is at the end of
// the text, with nothing selected and no modifier held. The keypad's arrows count, and Caps
// Lock is no modifier.
async function tilesKeys() {
    await withOpenPopup(async (target) => {
        await searchApps(target);
        const text = entryText();
        const { length } = text.text;
        const atEnd = () => text.cursor_position === -1 || text.cursor_position === length;
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Right);
            await selects(1, target);
            tapKey(keyboard, Clutter.KEY_Left);
            await selects(0, target);
            tapKey(keyboard, Clutter.KEY_Left);
            await waitFor('Left on the first tile to move the text cursor', () => !atEnd());
            assert(selectedRow() === 0, `row ${selectedRow()} is selected after Left on the first tile`);
            tapKey(keyboard, Clutter.KEY_Right);
            await waitFor('Right to move the text cursor back to the end', atEnd);
            assert(selectedRow() === 0, `Right with the cursor inside the text selected row ${selectedRow()}`);
            tapKey(keyboard, Clutter.KEY_Right);
            await selects(1, target);

            text.set_selection(0, -1);
            tapKey(keyboard, Clutter.KEY_Right);
            await waitFor('Right to end the text selection', () => !text.get_selection());
            assert(selectedRow() === 1, `Right with text selected selected row ${selectedRow()}`);

            // The key without a modifier after each shows that the modified one is done.
            text.cursor_position = -1;
            tapWith(keyboard, Clutter.KEY_Shift_L, Clutter.KEY_Right);
            tapWith(keyboard, Clutter.KEY_Control_L, Clutter.KEY_Right);
            tapKey(keyboard, Clutter.KEY_Right);
            await selects(2, target);
            tapKey(keyboard, Clutter.KEY_KP_Right);
            await selects(3, target);
            tapKey(keyboard, Clutter.KEY_KP_Left);
            await selects(2, target);

            tapKey(keyboard, Clutter.KEY_Caps_Lock);
            try {
                tapKey(keyboard, Clutter.KEY_Right);
                await selects(3, target);
            } finally {
                tapKey(keyboard, Clutter.KEY_Caps_Lock);
            }
            // With no result below or above the icons, Down and Up keep the selection, and so
            // does Right on the last icon.
            for (let step = 3; step < 5; step++) tapKey(keyboard, Clutter.KEY_Right);
            await selects(5, target);
            for (const key of [Clutter.KEY_Down, Clutter.KEY_Up, Clutter.KEY_Right, Clutter.KEY_Left]) tapKey(keyboard, key);
            await selects(4, target);
        });
    });
}

// Section 5.12: right to left, the first tile stands rightmost and Left goes to the next one.
// The check sets the direction on Kompas's own root only, as the `rtl-padding` check does.
async function tilesRightToLeft() {
    await withOpenPopup(async (target) => {
        const root = findActor('kompas-popup');
        const old = root.get_text_direction();
        try {
            root.set_text_direction(Clutter.TextDirection.RTL);
            await searchApps(target);
            await idle();
            const xs = tiles().map((tile) => extents(tile).x);
            assert(xs.every((x, at) => at === 0 || x < xs[at - 1]), `the tiles stand at ${xs}`);
            await withKeyboard(async (keyboard) => {
                tapKey(keyboard, Clutter.KEY_Left);
                await selects(1, target);
                tapKey(keyboard, Clutter.KEY_Left);
                await selects(2, target);
                tapKey(keyboard, Clutter.KEY_Right);
                await selects(1, target);
            });
        } finally {
            root.set_text_direction(old);
        }
    });
}

// Section 5.12: Down goes from any icon to the first result below the row, and Up from there
// returns to the icon left.
async function tilesDownAndUp() {
    await withMixedResults(async (target) => {
        const first = tiles().length;
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Right);
            tapKey(keyboard, Clutter.KEY_Right);
            await selects(2, target);
            tapKey(keyboard, Clutter.KEY_Down);
            await selects(first, target);
            assert(!isTile(findActors('kompas-row')[first]), 'the result below the icons is a tile');
            tapKey(keyboard, Clutter.KEY_Down);
            await selects(first + 1, target);
            tapKey(keyboard, Clutter.KEY_Up);
            await selects(first, target);
            tapKey(keyboard, Clutter.KEY_Up);
            await selects(2, target);
        });
    });
}

// Section 5.6: Ctrl+N and Ctrl+P take the same way from the icons and back as Down and Up.
async function tilesLetterKeys() {
    await withMixedResults(async (target) => {
        const first = tiles().length;
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Right);
            tapKey(keyboard, Clutter.KEY_Right);
            await selects(2, target);
            tapWith(keyboard, Clutter.KEY_Control_L, Clutter.KEY_n);
            await selects(first, target);
            tapWith(keyboard, Clutter.KEY_Control_L, Clutter.KEY_p);
            await selects(2, target);
        });
    });
}

function buttonOf(tile) {
    return childNamed(tile, 'kompas-row-actions');
}

// The button stands in the tile's top corner at the end side.
function assertCorner(tile, rtl) {
    const [whole, button] = [extents(tile), extents(buttonOf(tile))];
    const end = rtl ? button.x - whole.x : whole.right - button.right;
    const start = rtl ? whole.right - button.right : button.x - whole.x;
    assert(end >= -0.5 && end < start, `the button at ${button.x}-${button.right} is not at the end of the tile ${whole.x}-${whole.right}`);
    assert(button.y - whole.y >= -0.5 && button.y - whole.y < whole.height / 4, `the button at y ${button.y} is not at the top of the tile at ${whole.y}`);
}

const actionsShown = () => findActors('kompas-action-header').length === 1;

// Section 5.12 with section 5.6: the selected tile shows the actions button in its top corner at the end
// side, a secondary click on a tile lists its actions, and going back selects the same tile.
async function tilesActions() {
    await withOpenPopup(async (target) => {
        await searchApps(target);
        const root = findActor('kompas-popup');
        const old = root.get_text_direction();
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Right);
            await selects(1, target);
            const height = extents(tiles()[1]).height;
            await waitFor('the button to be laid out', () => buttonOf(tiles()[1]).visible && buttonOf(tiles()[1]).has_allocation());
            assert(extents(tiles()[0]).height === height, 'the button makes its tile taller');
            assertCorner(tiles()[1], false);
            try {
                root.set_text_direction(Clutter.TextDirection.RTL);
                await idle();
                await waitForLayout(target, [...target.resultIds]);
                assertCorner(tiles()[1], true);
            } finally {
                root.set_text_direction(old);
            }
            const id = target.resultIds[1];
            const assertBack = async () => {
                tapKey(keyboard, Clutter.KEY_Escape);
                await waitFor('the results again', () => !actionsShown() && tiles().length === 6);
                assert(target.resultIds[selectedRow()] === id, `${target.resultIds[selectedRow()]} is selected, not ${id}`);
            };
            tapKey(keyboard, Clutter.KEY_Tab);
            await waitFor('Tab to list the actions', actionsShown);
            await assertBack();
            await withPointer(async (pointer) => {
                await waitForLayout(target, [...target.resultIds]);
                await moveToCentre(pointer, rowFor(target, id));
                click(pointer, Clutter.BUTTON_SECONDARY);
                await waitFor('a secondary click to list the actions', actionsShown);
            });
            await assertBack();
            tapKey(keyboard, Clutter.KEY_F9);
            const pane = () => findActor('kompas-preview');
            const name = () => childNamed(pane(), 'kompas-preview-name').text;
            await waitFor('the pane', () => pane().visible);
            const shows = (at) => waitFor(`the pane to show tile ${at}`, () => name() === childNamed(tiles()[at], 'kompas-row-name').text);
            await shows(selectedRow());
            tapKey(keyboard, Clutter.KEY_Right);
            await selects(2, target);
            await shows(2);
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('the pane to close', () => !pane().visible);
        });
    });
}

// Section 5.12 with section 5.10: with Large Text, F9 leaves room for fewer tiles. When the selected
// icon drops out of the row, the last icon is selected.
async function tilesPaneRefit() {
    const iface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    await withSetting(iface, 'text-scaling-factor', new GLib.Variant('d', 1.5), () =>
        withOpenPopup(async (target) => {
            await searchApps(target);
            const whole = tiles().length;
            await withKeyboard(async (keyboard) => {
                for (let step = 1; step < whole; step++) tapKey(keyboard, Clutter.KEY_Right);
                await selects(whole - 1, target);
                tapKey(keyboard, Clutter.KEY_F9);
                await waitFor(`fewer than ${whole} tiles beside the pane`, () => tiles().length < whole);
                await selects(tiles().length - 1, target);
                await waitForLayout(target, [...target.resultIds]);
                assertOneLine(tiles().length);
                const narrow = tiles().length;
                tapKey(keyboard, Clutter.KEY_F9);
                await waitFor('every tile back', () => tiles().length === whole);
                await selects(narrow - 1, target);
            });
        }),
    );
}

// Section 5.12: monitors-changed cuts the row anew for the new width.
async function tilesMonitorRefit() {
    await withOpenPopup(async (target) => {
        await searchApps(target);
        await withKeyboard(async (keyboard) => {
            for (let step = 1; step < 6; step++) tapKey(keyboard, Clutter.KEY_Right);
            await selects(5, target);
        });
        const real = Main.layoutManager.primaryMonitor;
        try {
            Main.layoutManager.monitors[real.index] = { x: real.x, y: real.y, width: 400, height: real.height, index: real.index };
            Main.layoutManager.emit('monitors-changed');
            await waitFor('fewer tiles on a small monitor', () => tiles().length < 6);
            await selects(tiles().length - 1, target);
            await waitForLayout(target, [...target.resultIds]);
            assertOneLine(tiles().length);
        } finally {
            Main.layoutManager.monitors[real.index] = real;
            Main.layoutManager.emit('monitors-changed');
        }
        await waitFor('six tiles again', () => tiles().length === 6);
    });
}

// Section 5.12: a narrow popup holds fewer tiles.
async function tilesNarrow() {
    await withSetting(settings(), 'popup-width', new GLib.Variant('u', 30), () =>
        withOpenPopup(async (target) => {
            await searchApps(target);
            assertOneLine(3);
        }),
    );
}

// Section 5.12 with section 5.7: the favourites wrap to more lines, Right goes on to the next line, and
// Down and Up keep the column, or take the last tile of a shorter line.
async function tilesWrapped() {
    const shell = new Gio.Settings({ schema_id: 'org.gnome.shell' });
    await withSetting(shell, 'favorite-apps', new GLib.Variant('as', APPS), () =>
        withEmptyState('favourites', () =>
            withOpenPopup(async (target) => {
                await waitForLayout(target, APPS);
                const rows = tiles().map(extents);
                assert(rows.length === APPS.length, `${rows.length} tiles for ${APPS.length} favourites`);
                assert(rows.slice(0, 6).every((box) => box.y === rows[0].y), 'the first line breaks early');
                assert(rows[6].y >= rows[0].bottom - 0.5 && Math.abs(rows[6].x - rows[0].x) <= 0.5, `the seventh tile stands at ${rows[6].x},${rows[6].y}`);
                await withKeyboard(async (keyboard) => {
                    tapKey(keyboard, Clutter.KEY_Right);
                    tapKey(keyboard, Clutter.KEY_Right);
                    await selects(2, target);
                    tapKey(keyboard, Clutter.KEY_Down);
                    await selects(6, target);
                    tapKey(keyboard, Clutter.KEY_Up);
                    await selects(0, target);
                    for (let step = 1; step <= 6; step++) tapKey(keyboard, Clutter.KEY_Right);
                    await selects(6, target);
                    tapKey(keyboard, Clutter.KEY_Left);
                    await selects(5, target);
                });
            }),
        ),
    );
}

// Section 5.12 with section 10.10: a screen reader reads a tile's name, the badge as its description
// relation and the hidden description, and an app found by its alias comes first.
async function tilesAccessible() {
    await withSetting(settings(), 'aliases', new GLib.Variant('a(sss)', [['kompas', APP_ID, 'Kompas Test App']]), () =>
        withOpenPopup(async (target) => {
            await searchApps(target);
            assert(target.resultIds[0] === APP_ID, `the aliased app is not first: ${listed(target)}`);
            const tile = rowFor(target, APP_ID);
            const read = accessibleParts(tile);
            assert(read.labelActor === 'Kompas Test App', `a screen reader names the tile ${read.labelActor}`);
            assert(read.describedBy === 'kompas', `a screen reader reads the badge "${read.describedBy}"`);
            assert(read.description === 'Invented application for the headless shell test', `the description is ${read.description}`);
            const [badge, name] = ['kompas-row-badge', 'kompas-row-name'].map((part) => extents(childNamed(tile, part)));
            assert(badge.y >= name.bottom - 0.5, 'the alias badge is not under the name');
        }),
    );
}

// Section 5.12 with section 8.1: a late result leaves every tile, the selection and a click under way.
async function tilesLateClick() {
    await withSetting(settings(), 'aliases', new GLib.Variant('a(sss)', [['kompasprobe', APP_ID, 'Kompas Test App']]), () =>
        withProviderQuery('kompasprobe', async (target) => {
            await searchFor(target, 'kompasprobe', APP_ID);
            await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
            await waitForLayout(target, [APP_ID]);
            await withPointer(async (pointer) => {
                const tile = rowFor(target, APP_ID);
                await moveToCentre(pointer, tile);
                sendButton(pointer, Clutter.ButtonState.PRESSED);
                await waitFor('the tile to be pressed', () => tile.pressed);
                const count = target.resultIds.length;
                testProviders.slow.release();
                await waitFor('the late results', () => target.resultIds.length > count);
                await idle();
                assert(rowFor(target, APP_ID) === tile && tile.pressed, 'the late results ended the press');
                assert(selectedRow() === target.resultIds.indexOf(APP_ID), `row ${selectedRow()} is selected`);
                sendButton(pointer, Clutter.ButtonState.RELEASED);
                await waitFor('the click to close the popup', () => !target.isOpen);
            });
        }),
    );
}

export const tileChecks = [
    ['tiles-row', tilesRow],
    ['tiles-long-name', tilesLongName],
    ['tiles-keys', tilesKeys],
    ['tiles-right-to-left', tilesRightToLeft],
    ['tiles-down-and-up', tilesDownAndUp],
    ['tiles-letter-keys', tilesLetterKeys],
    ['tiles-actions', tilesActions],
    ['tiles-pane-refit', tilesPaneRefit],
    ['tiles-monitor-refit', tilesMonitorRefit],
    ['tiles-narrow', tilesNarrow],
    ['tiles-wrapped', tilesWrapped],
    ['tiles-accessible', tilesAccessible],
    ['tiles-late-click', tilesLateClick],
];
