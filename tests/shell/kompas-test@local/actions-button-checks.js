// Checks for the actions button of a result row (docs/architecture.md sections 5.2, 5.6 and
// 7.1). The test apps and the dark style command offer more than one action, and the web search
// row one.

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {
    isTile,
    APP_ID,
    LAUNCH_ID,
    LAUNCH_MARKER,
    assert,
    blend,
    childNamed,
    click,
    contrast,
    findActor,
    findActors,
    idle,
    modifiers,
    movePointer,
    moveToCentre,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    WEB_ID,
    sendButton,
    sendKey,
    setColorScheme,
    setHighContrast,
    settings,
    tapKey,
    waitFor,
    waitForLayout,
    withKeyboard,
    withOpenPopup,
    withPointer,
    withSetting,
} from './helpers.js';
import { snippetId, withSnippets } from './snippet-checks.js';

const COMMAND_ID = 'command:dark-style';
// An app that ties with the command, so "dark" lists both in the row of icons.
const DARK_APP_ID = 'kompas-dark-app.desktop';

function buttonOf(row) {
    return childNamed(row, 'kompas-row-actions');
}

// The indexes of the result rows whose button shows.
function shownButtons() {
    return findActors('kompas-row').flatMap((row, index) => (buttonOf(row)?.visible ? [index] : []));
}

function actionHeader() {
    return findActors('kompas-action-header')[0] ?? null;
}

function extents(actor) {
    const [x, y] = actor.get_transformed_position();
    const [width, height] = actor.get_transformed_size();
    return { x, y, width, height, right: x + width };
}

function markerExists() {
    return GLib.file_test(LAUNCH_MARKER, GLib.FileTest.EXISTS);
}

// A late provider group selects again, which can swallow a motion still queued (section 5.6).
async function searchAndSettle(target, query, id) {
    await searchFor(target, query, id);
    await waitFor('every provider to answer', () => !target.searching);
    await waitForLayout(target, [...target.resultIds]);
}

// The text is not reactive, so the pick at its centre is the row itself.
async function moveToText(pointer, row) {
    const text = extents(childNamed(row, 'kompas-row-name'));
    const x = Math.floor(text.x + text.width / 2);
    const y = Math.floor(text.y + text.height / 2);
    await movePointer(pointer, x, y);
    await waitFor('the row to be under the pointer', () => row.contains(global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y)));
}

// Puts the pointer on the row of `id`, away from its end, so the row's button shows.
async function hoverRowText(pointer, target, id) {
    await moveToText(pointer, rowFor(target, id));
    await waitFor(`${id} to be selected`, () => selectedRow() === target.resultIds.indexOf(id));
}

async function hoverButton(pointer, target, id) {
    await hoverRowText(pointer, target, id);
    const button = buttonOf(rowFor(target, id));
    assert(button?.visible, `the ${id} row shows no actions button`);
    await moveToCentre(pointer, button);
    return button;
}

async function buttonUp() {
    await waitFor('the pointer button to be up', () => !(modifiers() & Clutter.ModifierType.BUTTON1_MASK));
    await idle();
}

function assertOnlySelected(context) {
    const selected = selectedRow();
    const row = findActors('kompas-row')[selected];
    const expected = buttonOf(row) === null ? [] : [selected];
    const shown = shownButtons();
    assert(shown.join() === expected.join(), `${context}: buttons show on rows [${shown.join()}], expected [${expected.join()}]`);
}

// Section 5.2: the button is on the selected result only, only when the result has more than
// one action, and it moves with the keys and with the pointer.
async function buttonSelectedRow() {
    await withOpenPopup(async (target) => {
        await searchAndSettle(target, 'dark', COMMAND_ID);
        const command = target.resultIds.indexOf(COMMAND_ID);
        assert(command > 0 && target.resultIds.includes(DARK_APP_ID), `unexpected results: [${target.resultIds.join(', ')}]`);
        const without = findActors('kompas-row').flatMap((row, index) => (buttonOf(row) === null ? [target.resultIds[index]] : []));
        assert(without.join() === WEB_ID, `rows [${without.join()}] have no button, expected only the web row`);
        assert(buttonOf(rowFor(target, WEB_ID)) === null, 'the web search row has an actions button');
        assert(shownButtons().join() === '0', `after a search, buttons show on rows [${shownButtons().join()}]`);
        await withKeyboard(async (keyboard) => {
            for (let row = 1; row <= command; row++) {
                tapKey(keyboard, Clutter.KEY_Right);
                await waitFor(`tile ${row} to be selected`, () => selectedRow() === row);
                assertOnlySelected(`Right to tile ${row}`);
            }
            tapKey(keyboard, Clutter.KEY_Left);
            await waitFor('Left to select the tile before', () => selectedRow() === command - 1);
            assertOnlySelected('Left');
            // The web search row is last and offers one action.
            await selectResult(keyboard, target, WEB_ID);
            assert(shownButtons().length === 0, 'a result with one action shows a button');
            await selectResult(keyboard, target, target.resultIds[0]);
        });
        await withPointer(async (pointer) => {
            await hoverRowText(pointer, target, target.resultIds[1]);
            assertOnlySelected('hover on tile 1');
            await hoverRowText(pointer, target, target.resultIds[0]);
            assertOnlySelected('hover on tile 0');
        });
    });
}

// Section 5.2: a result that can show the button keeps its room, so neither its name nor its
// height changes when the selection moves, and the tiles of a row have one height.
async function buttonNoShift() {
    await withOpenPopup(async (target) => {
        await searchAndSettle(target, 'dark', COMMAND_ID);
        const measure = () =>
            findActors('kompas-row').map((row) => {
                const name = extents(childNamed(row, 'kompas-row-name'));
                return `${name.x},${name.width},${extents(row).height}`;
            });
        const before = measure();
        const heights = new Set(findActors('kompas-row').filter(isTile).map((row) => extents(row).height));
        assert(heights.size === 1, `tiles have the heights [${[...heights].join(', ')}]`);
        await withKeyboard(async (keyboard) => {
            for (const id of [target.resultIds[1], COMMAND_ID, target.resultIds[0], WEB_ID]) {
                await selectResult(keyboard, target, id);
                await waitForLayout(target, [...target.resultIds]);
                await idle();
                assert(measure().join(';') === before.join(';'), `with ${id} selected the rows measure ${measure().join(';')}, before ${before.join(';')}`);
            }
        });
    });
}

// Section 5.6: a primary click on the button, a Ctrl click and a secondary click open the action
// list and run nothing.
async function buttonClick() {
    assert(!markerExists(), 'the launch marker exists before the check');
    for (const [name, button, ctrl] of [
        ['a click', Clutter.BUTTON_PRIMARY, false],
        ['a Ctrl click', Clutter.BUTTON_PRIMARY, true],
        ['a secondary click', Clutter.BUTTON_SECONDARY, false],
    ]) {
        await withOpenPopup(async (target) => {
            await searchAndSettle(target, 'Kompas Launch', LAUNCH_ID);
            await withPointer(async (pointer) => {
                await hoverButton(pointer, target, LAUNCH_ID);
                await withKeyboard(async (keyboard) => {
                    if (ctrl) {
                        sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
                        await waitFor('Ctrl to be down', () => modifiers() & Clutter.ModifierType.CONTROL_MASK);
                    }
                    click(pointer, button);
                    await waitFor(`${name} on the button to show the action list`, () => actionHeader() !== null);
                    if (ctrl) sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
                });
                await idle();
                assert(childNamed(actionHeader(), 'kompas-row-name').text === 'Kompas Launch App', `${name} opened the actions of another result`);
                assert(target.isOpen, `${name} on the button closed the popup`);
                assert(!markerExists(), `${name} on the button started the app`);
            });
        });
    }
}

// Section 5.6: a press on the button never runs the default action, wherever it is released, and
// also when the button goes away under it because the selection moved.
async function buttonPressLeaves() {
    const cases = {
        'released on the row text': async (pointer, _keyboard, target) => {
            await moveToText(pointer, rowFor(target, target.resultIds[0]));
        },
        'released after Right hid the button': async (_pointer, keyboard) => {
            tapKey(keyboard, Clutter.KEY_Right);
            await waitFor('Right to select the next tile', () => selectedRow() === 1);
        },
        'dragged to another row': async (pointer, _keyboard, target) => {
            await hoverRowText(pointer, target, target.resultIds[1]);
        },
    };
    for (const [name, leave] of Object.entries(cases)) {
        await withOpenPopup(async (target) => {
            await searchAndSettle(target, 'Kompas', LAUNCH_ID);
            const pressed = target.resultIds[0];
            assert(target.resultIds.length > 1, 'the check needs a second result');
            await withPointer(async (pointer) => {
                await hoverRowText(pointer, target, target.resultIds[1]);
                await hoverButton(pointer, target, pressed);
                await withKeyboard(async (keyboard) => {
                    sendButton(pointer, Clutter.ButtonState.PRESSED);
                    await waitFor('the pointer button to be down', () => modifiers() & Clutter.ModifierType.BUTTON1_MASK);
                    await leave(pointer, keyboard, target);
                    sendButton(pointer, Clutter.ButtonState.RELEASED);
                    await buttonUp();
                });
                assert(target.isOpen, `a press on the button ${name} ran an action`);
                assert(actionHeader() === null, `a press on the button ${name} opened the action list`);
            });
        });
    }
}

// Section 5.6: a click on the row beside the button still runs the default action.
async function buttonRowClick() {
    assert(!markerExists(), 'the launch marker exists before the check');
    await withOpenPopup(async (target) => {
        await searchAndSettle(target, 'Kompas Launch', LAUNCH_ID);
        await withPointer(async (pointer) => {
            await hoverRowText(pointer, target, LAUNCH_ID);
            assert(buttonOf(rowFor(target, LAUNCH_ID)).visible, 'the hovered row shows no button');
            click(pointer);
            await waitFor('a click on the row to close the popup', () => !target.isOpen);
        });
    });
    await waitFor('the launched app to create its marker file', markerExists);
    Gio.File.new_for_path(LAUNCH_MARKER).delete(null);
}

function rgba({ red, green, blue, alpha }) {
    return `${red},${green},${blue},${alpha}`;
}

// The button's fill and ring, as St draws them now.
function surface(actor) {
    const node = actor.get_theme_node();
    const shadow = node.get_box_shadow();
    return { fill: rgba(node.get_background_color()), ring: shadow === null ? 'none' : rgba(shadow.color) };
}

// Section 5.6: the pointer on the button keeps the row selected and its button shown, the button
// shows the hover, and only motion selects: a still pointer on a button leaves the keys alone.
async function buttonHover() {
    await withOpenPopup(async (target) => {
        await searchAndSettle(target, 'Kompas', APP_ID);
        assert(target.resultIds.length > 3, `too few results: [${target.resultIds.join(', ')}]`);
        const id = target.resultIds[1];
        const button = buttonOf(rowFor(target, id));
        await withPointer(async (pointer) => {
            await hoverRowText(pointer, target, id);
            const resting = surface(button);
            let changes = 0;
            const handler = button.connect('notify::visible', () => changes++);
            try {
                await moveToCentre(pointer, button);
                await waitFor('the button to show the hover', () => button.has_style_pseudo_class('hover'));
                const hovered = surface(button);
                assert(hovered.fill !== resting.fill, `the hovered button keeps the fill ${resting.fill}`);
                assert(hovered.ring !== 'none' && hovered.ring !== resting.ring, `the hovered button's ring is ${hovered.ring}, resting ${resting.ring}`);
                assert(selectedRow() === 1 && button.visible, `over the button, row ${selectedRow()} is selected`);
                assert(changes === 0, `the button changed visibility ${changes} times`);
            } finally {
                button.disconnect(handler);
            }
            // The room of another row's hidden button selects that row, as the rest of it does.
            const slot = extents(childNamed(rowFor(target, target.resultIds[2]), 'kompas-row-actions-slot'));
            await movePointer(pointer, Math.floor(slot.x + slot.width / 2), Math.floor(slot.y + slot.height / 2));
            await waitFor('the row of the hidden button to be selected', () => selectedRow() === 2);
            assertOnlySelected('hover on a hidden button');
            await withKeyboard(async (keyboard) => {
                tapKey(keyboard, Clutter.KEY_Right);
                await waitFor('Right to select tile 3', () => selectedRow() === 3);
            });
            await idle();
            await idle();
            assert(selectedRow() === 3, `row ${selectedRow()} is selected under a still pointer after Right`);
            assertOnlySelected('Right under a still pointer');
        });
    });
}

function showing(actor) {
    return actor.get_accessible().ref_state_set().contains_state(Atk.StateType.SHOWING);
}

// Section 5.2: a screen reader names the button "Actions", it takes no key focus, and a hidden
// one is neither shown to a screen reader nor picked by the pointer.
async function buttonAccessible() {
    await withOpenPopup(async (target) => {
        await searchAndSettle(target, 'Kompas', APP_ID);
        const [first, second] = findActors('kompas-row').map(buttonOf);
        const accessible = first.get_accessible();
        assert(accessible.get_name() === 'Actions', `the button is named ${accessible.get_name()}`);
        assert(accessible.get_role() === Atk.Role.PUSH_BUTTON, `the button's role is ${Atk.role_get_name(accessible.get_role())}`);
        assert(!first.can_focus, 'the button can take key focus');
        await waitFor('the shown button to be showing', () => showing(first));
        assert(!second.visible && !showing(second), 'a hidden button is shown to a screen reader');
        const slot = extents(second.get_parent());
        const picked = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, slot.x + slot.width / 2, slot.y + slot.height / 2);
        assert(picked === findActors('kompas-row')[1], `the pointer picks ${picked?.name} where the hidden button is`);
        await withPointer(async (pointer) => {
            await hoverButton(pointer, target, APP_ID);
            click(pointer);
            await waitFor('the action list', () => actionHeader() !== null);
        });
        const focus = global.stage.key_focus;
        assert(focus === findActor('kompas-entry').clutter_text, `the key focus is on ${focus?.name} after a click on the button`);
    });
}

// Section 5.2: the button is round, 2em on a row and 1.6em on a tile, and its icon is one the
// shell finds. The web search row is 2.6em high, which gives the size of an em.
async function buttonSize() {
    assert(new St.IconTheme().has_icon('view-more-symbolic'), 'the icon theme has no view-more-symbolic');
    const id = snippetId('button-size');
    await withSnippets([['button-size', 'Kompas Test note', 'Invented']], () =>
        withOpenPopup(async (target) => {
            await searchAndSettle(target, 'Kompas Test', id);
            await withKeyboard(async (keyboard) => {
                for (const [found, ems] of [[APP_ID, 1.6], [id, 2]]) {
                    await selectResult(keyboard, target, found);
                    const row = rowFor(target, found);
                    const button = buttonOf(row);
                    await waitFor('the button to be laid out', () => button.visible && button.has_allocation());
                    const em = extents(rowFor(target, WEB_ID)).height / 2.6;
                    const { width, height } = extents(button);
                    // St rounds a length to whole pixels.
                    assert(Math.abs(width - ems * em) <= 1, `the ${found} button is ${width} by ${height} px, wanted ${ems} em of ${em} px`);
                    assert(width === height, `the button is ${width} by ${height} px, not round`);
                    assert(height <= extents(row).height, 'the button is higher than its row');
                    assert(button.get_child().icon_name === 'view-more-symbolic', `the icon is ${button.get_child().icon_name}`);
                }
            });
        }),
    );
}

// The row's end holds text, badge and button in that order along the text direction, all beside
// the scroll bar.
function assertRowEnd(target, id, rtl) {
    const row = rowFor(target, id);
    const [text, badge, button] = ['kompas-row-text', 'kompas-row-badge', 'kompas-row-actions'].map((name) => extents(childNamed(row, name)));
    const [first, second, third] = rtl ? [button, badge, text] : [text, badge, button];
    const where = rtl ? 'right to left' : 'left to right';
    assert(first.right <= second.x && second.right <= third.x, `${where}, text ${text.x}-${text.right}, badge ${badge.x}-${badge.right}, button ${button.x}-${button.right}`);
    const scroll = extents(findActor('kompas-results'));
    const list = extents(findActor('kompas-results-list'));
    const barIsBeside = rtl ? list.x > scroll.x : list.right < scroll.right;
    assert(barIsBeside, `${where}, the list at ${list.x}-${list.right} leaves no scroll bar in ${scroll.x}-${scroll.right}`);
    assert(button.x >= list.x && button.right <= list.right, `${where}, the button at ${button.x}-${button.right} leaves the list at ${list.x}-${list.right}`);
}

// Section 5.2: a badge and the button fit in one row beside the scroll bar, left to right and
// right to left, here the alias badge of a snippet. The direction is set on Kompas's own root
// only (section 13.2).
async function buttonDirection() {
    const id = snippetId('button-1');
    const snippets = [1, 2, 3, 4].map((number) => [`button-${number}`, `Kompas note ${number}`, 'Invented']);
    await withSetting(settings(), 'list-rows', new GLib.Variant('u', 4), () =>
        withSetting(settings(), 'aliases', new GLib.Variant('a(sss)', [['kompas', id, 'Kompas note 1']]), () =>
            withSnippets(snippets, () =>
                withOpenPopup(async (target) => {
                    await searchAndSettle(target, 'kompas', id);
                    const root = findActor('kompas-popup');
                    const old = root.get_text_direction();
                    try {
                        await withKeyboard((keyboard) => selectResult(keyboard, target, id));
                        const adjustment = findActor('kompas-results').vadjustment;
                        await waitFor('the list to scroll', () => adjustment.upper > adjustment.page_size);
                        await idle();
                        assertRowEnd(target, id, false);
                        root.set_text_direction(Clutter.TextDirection.RTL);
                        await waitFor('the button to move to the left', () => {
                            const row = rowFor(target, id);
                            return extents(childNamed(row, 'kompas-row-actions')).x < extents(childNamed(row, 'kompas-row-text')).x;
                        });
                        assertRowEnd(target, id, true);
                    } finally {
                        root.set_text_direction(old);
                    }
                }),
            ),
        ),
    );
}

// Section 7.1: neither the action list's header nor its rows has a button.
async function buttonNotInActionList() {
    await withOpenPopup(async (target) => {
        await searchAndSettle(target, 'Kompas Test', APP_ID);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, APP_ID);
            tapKey(keyboard, Clutter.KEY_Tab);
            await waitFor('the action list', () => actionHeader() !== null);
        });
        const buttons = findActors('kompas-row-actions', findActor('kompas-results-list'));
        assert(buttons.length === 0, `the action list holds ${buttons.length} actions buttons`);
        assert(findActors('kompas-row-actions-slot', findActor('kompas-results-list')).length === 0, 'the action list keeps room for a button');
    });
}

// `color` on `base`, both as St reports them.
function over(color, base) {
    return { ...blend(color, base), alpha: 255 };
}

// The contrast of the button's icon against what shows behind it: the button's background on the
// selected row's on the popup's, each with its transparency.
function iconContrast(row) {
    const box = findActor('kompas-box').get_theme_node().get_background_color();
    assert(box.alpha === 255, `the popup's background has alpha ${box.alpha}`);
    const button = buttonOf(row);
    const surface = over(button.get_theme_node().get_background_color(), over(row.get_theme_node().get_background_color(), box));
    return contrast(button.get_child().get_theme_node().get_foreground_color(), surface);
}

// Section 5.2: the button follows the theme: its icon reads against its background, resting and
// hovered, with 3:1 (the WCAG 2.x minimum for UI components), in dark, light and high contrast.
async function buttonContrast() {
    const scheme = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    const old = scheme.get_string('color-scheme');
    const oldContrast = St.Settings.get().high_contrast;
    try {
        for (const { style, high } of [
            { style: 'default', high: false },
            { style: 'prefer-light', high: false },
            { style: 'default', high: true },
            { style: 'prefer-dark', high: true },
        ]) {
            await setColorScheme(style);
            await setHighContrast(high);
            await withOpenPopup(async (target) => {
                await searchAndSettle(target, 'Kompas Test', APP_ID);
                const row = rowFor(target, APP_ID);
                const label = `${style}${high ? ' high contrast' : ''}`;
                const resting = iconContrast(row);
                assert(resting >= 3, `in ${label} the icon has a contrast of ${resting.toFixed(2)}`);
                await withPointer(async (pointer) => {
                    const button = await hoverButton(pointer, target, APP_ID);
                    await waitFor('the button to show the hover', () => button.has_style_pseudo_class('hover'));
                    const hovered = iconContrast(row);
                    assert(hovered >= 3, `in ${label} the hovered icon has a contrast of ${hovered.toFixed(2)}`);
                });
            });
        }
    } finally {
        await setHighContrast(oldContrast);
        await setColorScheme(old);
    }
}

export const actionsButtonChecks = [
    ['actions-button-selected-row', buttonSelectedRow],
    ['actions-button-no-shift', buttonNoShift],
    ['actions-button-click', buttonClick],
    ['actions-button-press-leaves', buttonPressLeaves],
    ['actions-button-row-click', buttonRowClick],
    ['actions-button-hover', buttonHover],
    ['actions-button-accessible', buttonAccessible],
    ['actions-button-size', buttonSize],
    ['actions-button-direction', buttonDirection],
    ['actions-button-not-in-action-list', buttonNotInActionList],
    ['actions-button-contrast', buttonContrast],
];
