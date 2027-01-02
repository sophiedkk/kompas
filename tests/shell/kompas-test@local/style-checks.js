// Checks for the look of docs/architecture.md section 5.2 that depends on the session:
// high contrast and the text direction.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { setHighContrast } from './color-helpers.js';
import {
    APP_ID,
    assert,
    childNamed,
    findActor,
    findActors,
    rowFor,
    searchFor,
    selectResult,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
} from './helpers.js';
import { snippetId, withSnippets } from './snippet-helpers.js';

const DIMMED = 178;
const FULL = 255;

const NOTE_ID = snippetId('style-1');

// The underline attributes of the label's Pango layout (pango_attr_list_to_string).
function underlines(label) {
    const serialized = label.clutter_text.get_layout().get_attributes()?.to_string() ?? '';
    return serialized.split('\n').filter((line) => line.includes(' underline '));
}

// The description and name of a card's row, and the name of the app's tile.
function appRowStyle(target) {
    const row = rowFor(target, NOTE_ID);
    const [name, description] = ['kompas-row-name', 'kompas-row-description'].map((part) => childNamed(row, part));
    const tile = childNamed(rowFor(target, APP_ID), 'kompas-row-name');
    assert(name && description && tile, `the ${APP_ID} tile lacks a name or the ${NOTE_ID} row a description`);
    const weight = (label) => label.get_theme_node().get_font().get_weight();
    return {
        opacity: description.opacity,
        weight: weight(name),
        tile: weight(tile),
        underlined: underlines(name).length,
        tileUnderlined: underlines(tile).length,
    };
}

async function searchBoth(target) {
    await searchFor(target, 'Kompas', APP_ID);
    await searchFor(target, 'Kompas', NOTE_ID);
}

// Section 5.2: high contrast drops the dimming of line 2, bolds the names of rows alone and
// underlines a row's match, both on a live change while the popup is open and on the next open.
async function highContrast() {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.a11y.interface' });
    const old = settings.get_boolean('high-contrast');
    await setHighContrast(false);
    try {
        await withSnippets([['style-1', 'Kompas invented note', 'Invented note text']], async () => {
        await withOpenPopup(async (target) => {
            await searchBoth(target);
            const normal = appRowStyle(target);
            assert(normal.opacity === DIMMED, `line 2 has opacity ${normal.opacity} without high contrast`);
            assert(normal.weight < Pango.Weight.BOLD, `the name has weight ${normal.weight} without high contrast`);
            assert(normal.underlined === 0, 'a match is underlined without high contrast');
            await setHighContrast(true);
            await waitFor('line 2 to lose its dimming', () => appRowStyle(target).opacity === FULL);
            await waitFor('the name to turn bold', () => appRowStyle(target).weight === Pango.Weight.BOLD);
            await waitFor('the match to be underlined', () => appRowStyle(target).underlined === 1);
        });
        await withOpenPopup(async (target) => {
            await searchBoth(target);
            const { opacity, weight, tile, underlined, tileUnderlined } = appRowStyle(target);
            assert(opacity === FULL, `line 2 has opacity ${opacity} on the next open in high contrast`);
            assert(weight === Pango.Weight.BOLD, `the name has weight ${weight} on the next open in high contrast`);
            assert(underlined === 1, 'the match of a row is not underlined on the next open');
            assert(tile < Pango.Weight.BOLD && tileUnderlined === 0, `a tile's name has weight ${tile} and ${tileUnderlined} underlines`);
        });
        await setHighContrast(false);
        await withOpenPopup(async (target) => {
            await searchBoth(target);
            const { opacity, underlined } = appRowStyle(target);
            assert(opacity === DIMMED, `line 2 has opacity ${opacity} after high contrast is off`);
            assert(underlined === 0, 'a match stays underlined after high contrast is off');
        });
        });
    } finally {
        await setHighContrast(old);
    }
}

function backArrow() {
    return childNamed(findActor('kompas-action-header'), 'kompas-back-icon').icon_name;
}

function actionRowPadding() {
    const row = findActors('kompas-action-row')[0];
    assert(row, 'no kompas-action-row actor on the stage');
    const node = row.get_theme_node();
    return { left: node.get_padding(St.Side.LEFT), right: node.get_padding(St.Side.RIGHT) };
}

async function actionPadding(keyboard, target) {
    await selectResult(keyboard, target, APP_ID);
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
    const padding = { ...actionRowPadding(), arrow: backArrow() };
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor('the results again', () => findActors('kompas-action-row').length === 0);
    return padding;
}

// Section 5.2 and section 7.1: the action rows' wide padding sits on the side the text starts from,
// and the back arrow points to that side. The check
// sets the direction on Kompas's own root only (clutter_actor_set_text_direction passes it to
// every child, clutter-actor.c, Mutter 51.2), so the shell's default direction stays.
async function rtlPadding() {
    await withOpenPopup(async (target) => {
        const root = findActor('kompas-popup');
        const old = root.get_text_direction();
        try {
            await withKeyboard(async (keyboard) => {
                await searchFor(target, 'Kompas Test', APP_ID);
                const ltr = await actionPadding(keyboard, target);
                assert(ltr.left > ltr.right, `left to right, the action row pads ${ltr.left} px left and ${ltr.right} px right`);
                assert(ltr.arrow === 'go-previous-symbolic', `left to right, the back arrow is ${ltr.arrow}`);
                root.set_text_direction(Clutter.TextDirection.RTL);
                const rtl = await actionPadding(keyboard, target);
                assert(rtl.right === ltr.left && rtl.left === ltr.right, `right to left, the action row pads ${rtl.left} px left and ${rtl.right} px right`);
                assert(rtl.arrow === 'go-next-symbolic', `right to left, the back arrow is ${rtl.arrow}`);
            });
        } finally {
            root.set_text_direction(old);
        }
    });
}

export const styleChecks = [
    ['high-contrast', highContrast],
    ['rtl-padding', rtlPadding],
];
