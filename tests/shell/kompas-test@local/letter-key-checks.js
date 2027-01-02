// Checks for Ctrl+N and Ctrl+P (docs/architecture.md section 5.6).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { copy, withHistory, MARK } from './clipboard-checks.js';
import { withView } from './clipboard-view-checks.js';
import {
    assert,
    findActor,
    findActors,
    searchFor,
    selectedRow,
    sendKey,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
} from './helpers.js';
import { snippetId, withSnippets } from './snippet-checks.js';

// The evdev codes of the keys that have N, P, L and R on a US layout.
const EVDEV_N = 49;
const EVDEV_P = 25;
const EVDEV_L = 38;
const EVDEV_R = 19;

// The type of a keyboard layout in the input sources.
const XKB = 'xkb';

const NOTES = [
    ['letters-1', 'Kompas letters one', 'First invented text'],
    ['letters-2', 'Kompas letters two', 'Second invented text'],
    ['letters-3', 'Kompas letters three', 'Third invented text'],
];

const entryText = () => findActor('kompas-entry').get_text();

// Holds `modifiers` around `press`.
function holding(keyboard, modifiers, press) {
    for (const modifier of modifiers) sendKey(keyboard, modifier, Clutter.KeyState.PRESSED);
    press();
    for (const modifier of modifiers) sendKey(keyboard, modifier, Clutter.KeyState.RELEASED);
}

// Taps the key at the evdev code `code`, whatever the layout makes of it.
function tapCode(keyboard, code) {
    keyboard.notify_key(GLib.get_monotonic_time(), code, Clutter.KeyState.PRESSED);
    keyboard.notify_key(GLib.get_monotonic_time(), code, Clutter.KeyState.RELEASED);
}

const ctrlKey = (keyboard, key) => holding(keyboard, [Clutter.KEY_Control_L], () => tapKey(keyboard, key));

const ctrlCode = (keyboard, code) => holding(keyboard, [Clutter.KEY_Control_L], () => tapCode(keyboard, code));

const rowSelected = (index) => waitFor(`row ${index} to be selected, not ${selectedRow()}`, () => selectedRow() === index);

function actionSelected(index) {
    const selected = () => findActors('kompas-action-row').findIndex((row) => row.has_style_pseudo_class('selected'));
    return waitFor(`action ${index} to be selected, not ${selected()}`, () => selected() === index);
}

// Section 5.6: Ctrl+N and Ctrl+P move in the results and the actions, with Caps Lock on too,
// and not with Shift held beside Ctrl. None of them types.
async function letterKeysMove() {
    await withSnippets(NOTES, () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'Kompas letters', snippetId('letters-1'));
            await waitFor('every provider to answer', () => !target.searching);
            await withKeyboard(async (keyboard) => {
                ctrlKey(keyboard, Clutter.KEY_n);
                await rowSelected(1);
                ctrlKey(keyboard, Clutter.KEY_p);
                await rowSelected(0);

                // Had Ctrl+Shift+N moved too, the row after next would be selected.
                holding(keyboard, [Clutter.KEY_Control_L, Clutter.KEY_Shift_L], () => tapCode(keyboard, EVDEV_N));
                ctrlKey(keyboard, Clutter.KEY_n);
                await rowSelected(1);

                tapKey(keyboard, Clutter.KEY_Caps_Lock);
                try {
                    ctrlCode(keyboard, EVDEV_N);
                    await rowSelected(2);
                    ctrlCode(keyboard, EVDEV_P);
                    await rowSelected(1);
                } finally {
                    tapKey(keyboard, Clutter.KEY_Caps_Lock);
                }
                assert(entryText() === 'Kompas letters', `the entry holds "${entryText()}"`);

                tapKey(keyboard, Clutter.KEY_Tab);
                await waitFor('the action list', () => findActors('kompas-action-row').length > 1);
                ctrlKey(keyboard, Clutter.KEY_n);
                await actionSelected(1);
                ctrlKey(keyboard, Clutter.KEY_p);
                await actionSelected(0);
            });
        }),
    );
}

// Section 5.6: they move in the clipboard view too.
async function letterKeysClipboard() {
    await withHistory(async () => {
        await copy(`${MARK} letters older`);
        await copy(`${MARK} letters newer`);
        await withView(async (_target, keyboard) => {
            await rowSelected(0);
            ctrlKey(keyboard, Clutter.KEY_n);
            await rowSelected(1);
            ctrlKey(keyboard, Clutter.KEY_p);
            await rowSelected(0);
        });
    });
}

// Waits for the key at `code` to type `typed`, which shows that the new keymap is in use, and
// leaves the entry empty. One tap at a time is on its way, so none is left to type later.
async function layoutTypes(keyboard, code, typed) {
    const text = findActor('kompas-entry');
    let sent = false;
    text.set_text('');
    await waitFor(`the key at ${code} to type ${typed}`, () => {
        if (text.get_text() === typed) return true;
        if (sent && text.get_text() === '') return false;
        text.set_text('');
        tapCode(keyboard, code);
        sent = true;
        return false;
    });
    text.set_text('');
}

// Runs `body` over three results with `layout` as the keyboard's, and puts the old one back.
async function withLayout(layout, code, typed, body) {
    const sources = new Gio.Settings({ schema_id: 'org.gnome.desktop.input-sources' });
    await withSnippets(NOTES, () =>
        withOpenPopup(async (target) => {
            await withKeyboard(async (keyboard) => {
                try {
                    sources.set_value('sources', new GLib.Variant('a(ss)', [[XKB, layout]]));
                    await layoutTypes(keyboard, code, typed);
                    await searchFor(target, 'Kompas letters', snippetId('letters-1'));
                    await waitFor('every provider to answer', () => !target.searching);
                    await rowSelected(0);
                    await body(keyboard);
                } finally {
                    sources.reset('sources');
                    // The next check types on the US layout again.
                    await layoutTypes(keyboard, EVDEV_N, 'n');
                }
            });
        }),
    );
}

// Section 5.6: a Russian layout has no N or P, so the keys that have them on a US layout count.
async function letterKeysRussian() {
    await withLayout('ru', EVDEV_N, 'т', async (keyboard) => {
        ctrlCode(keyboard, EVDEV_N);
        await rowSelected(1);
        ctrlCode(keyboard, EVDEV_P);
        await rowSelected(0);
    });
}

// Section 5.6: Dvorak types N and P with the keys that have L and R on a US layout, and B and L with the
// keys that have N and P there.
async function letterKeysDvorak() {
    await withLayout('us+dvorak', EVDEV_L, 'n', async (keyboard) => {
        ctrlCode(keyboard, EVDEV_L);
        await rowSelected(1);
        ctrlCode(keyboard, EVDEV_R);
        await rowSelected(0);
        // Had the US place of N moved too, the row after next would be selected.
        ctrlCode(keyboard, EVDEV_N);
        ctrlCode(keyboard, EVDEV_L);
        await rowSelected(1);
    });
}

export const letterKeyChecks = [
    ['letter-keys-move', letterKeysMove],
    ['letter-keys-clipboard', letterKeysClipboard],
    ['letter-keys-russian', letterKeysRussian],
    ['letter-keys-dvorak', letterKeysDvorak],
];
