// Checks for keys while an input method composes a word (docs/architecture.md section 5.14). A
// stand-in Clutter.InputMethod takes the place of the shell's, on the path IBus takes.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { copy, withHistory, MARK } from './clipboard-checks.js';
import { withView } from './clipboard-view-checks.js';
import {
    WEB_ID,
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

// NOTE: like vfunc_filter_key_event in js/misc/inputMethod.js (tag 51.2), it takes every key
// and hands back those it does not want with notify_key_event.
const StandIn = GObject.registerClass(
    class KompasTestInputMethod extends Clutter.InputMethod {
        _init() {
            super._init();
            // The symbols of the keys pressed, and which of them it keeps.
            this.got = [];
            this.keeps = () => true;
        }

        vfunc_focus_in() {}

        vfunc_focus_out() {}

        vfunc_reset() {}

        vfunc_set_cursor_location() {}

        vfunc_set_surrounding() {}

        vfunc_update_content_hints() {}

        vfunc_update_content_purpose() {}

        vfunc_filter_key_event(event) {
            const symbol = event.get_key_symbol();
            if (event.type() === Clutter.EventType.KEY_PRESS) this.got.push(symbol);
            if (!this.keeps(symbol)) this.notify_key_event(event, false);
            return true;
        }
    },
);

const COMPOSED = 'にほ';

const entryText = () => findActor('kompas-entry').clutter_text;

export async function compose(inputMethod, text) {
    const length = text === null ? 0 : text.length;
    inputMethod.set_preedit_text(text, length, length, Clutter.PreeditResetMode.CLEAR);
    await waitFor(`the entry to ${text === null ? 'drop' : 'show'} the composed text`, () => entryText().has_preedit() === (text !== null));
}

// Puts the stand-in in the shell's place while `body` runs. The popup opens in `body`, so that
// its entry takes the focus with the stand-in.
export async function withStandIn(body) {
    const backend = global.stage.context.get_backend();
    const inputMethod = new StandIn();
    backend.set_input_method(inputMethod);
    try {
        await body(inputMethod);
    } finally {
        backend.set_input_method(Main.inputMethod);
    }
}

// Presses `key` with `modifiers` held and waits for the input method to get it, which it never
// does when the popup takes the key.
async function reaches(keyboard, inputMethod, key, modifiers = []) {
    const before = inputMethod.got.length;
    for (const modifier of modifiers) sendKey(keyboard, modifier, Clutter.KeyState.PRESSED);
    tapKey(keyboard, key);
    for (const modifier of modifiers) sendKey(keyboard, modifier, Clutter.KeyState.RELEASED);
    await waitFor(`the input method to get key ${key}`, () => inputMethod.got.slice(before).includes(key));
}

// Every key the popup takes in the results.
const POPUP_KEYS = [
    [Clutter.KEY_Down],
    [Clutter.KEY_Up],
    [Clutter.KEY_Right],
    [Clutter.KEY_Left],
    [Clutter.KEY_Page_Down],
    [Clutter.KEY_Page_Up],
    [Clutter.KEY_n, [Clutter.KEY_Control_L]],
    [Clutter.KEY_p, [Clutter.KEY_Control_L]],
    [Clutter.KEY_Tab],
    [Clutter.KEY_Menu],
    [Clutter.KEY_F10, [Clutter.KEY_Shift_L]],
    [Clutter.KEY_F9],
    [Clutter.KEY_BackSpace],
    [Clutter.KEY_comma, [Clutter.KEY_Control_L]],
    [Clutter.KEY_question, [Clutter.KEY_Control_L]],
    [Clutter.KEY_Return, [Clutter.KEY_Control_L]],
    [Clutter.KEY_Return],
    [Clutter.KEY_Escape],
];

const actionsShown = () => findActors('kompas-action-row').length > 0;

// Section 5.14: while a word is composed, every key the popup takes goes to the input method and
// does nothing in the popup. Once the word is gone, the popup takes them again.
async function composingKeepsKeys() {
    await withStandIn((inputMethod) =>
        withOpenPopup(async (target) => {
            // Apps, so that Left and Right have icons to move along.
            await searchFor(target, 'Kompas', WEB_ID);
            await waitFor('every provider to answer', () => !target.searching);
            await withKeyboard(async (keyboard) => {
                await compose(inputMethod, COMPOSED);
                for (const [key, modifiers] of POPUP_KEYS) await reaches(keyboard, inputMethod, key, modifiers);
                assert(target.isOpen, 'a key closed the popup');
                assert(selectedRow() === 0, `row ${selectedRow()} is selected`);
                assert(!actionsShown(), 'a key showed the actions');
                assert(!findActor('kompas-preview').visible, 'F9 showed the pane');
                assert(target.resultIds.length > 1 && entryText().text === 'Kompas', `the entry holds "${entryText().text}"`);

                await compose(inputMethod, null);
                const before = inputMethod.got.length;
                tapKey(keyboard, Clutter.KEY_Right);
                await waitFor('Right to move along the icons', () => selectedRow() === 1);
                assert(!inputMethod.got.slice(before).includes(Clutter.KEY_Right), 'the input method got a key the popup takes');
                tapKey(keyboard, Clutter.KEY_Escape);
                await waitFor('Escape to close the popup', () => !target.isOpen);
            });
        }),
    );
}

// Section 5.14: a key the input method hands back acts in the popup, while it still composes.
async function composingHandsBack() {
    await withStandIn((inputMethod) =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'Kompas', WEB_ID);
            await waitFor('every provider to answer', () => !target.searching);
            await withKeyboard(async (keyboard) => {
                inputMethod.keeps = () => false;
                await compose(inputMethod, COMPOSED);
                await reaches(keyboard, inputMethod, Clutter.KEY_Right);
                await waitFor('Right to move along the icons', () => selectedRow() === 1);
                await reaches(keyboard, inputMethod, Clutter.KEY_p, [Clutter.KEY_Control_L]);
                await reaches(keyboard, inputMethod, Clutter.KEY_Tab);
                await waitFor('Tab to list the actions', actionsShown);
                await reaches(keyboard, inputMethod, Clutter.KEY_Escape);
                await waitFor('Escape to go back', () => !actionsShown());
                assert(entryText().has_preedit(), 'the word is not composed any more');
                await reaches(keyboard, inputMethod, Clutter.KEY_Escape);
                await waitFor('Escape to close the popup', () => !target.isOpen);
            });
        }),
    );
}

// Section 5.14: in the clipboard view, Backspace and Escape stay the input method's while it
// composes in the empty entry, and leave the view afterwards.
async function composingInClipboard() {
    await withStandIn((inputMethod) =>
        withHistory(async () => {
            await copy(`${MARK} composing`);
            await withView(async (target, keyboard) => {
                await compose(inputMethod, COMPOSED);
                const inView = () => findActor('kompas-entry').hint_text === 'Search clipboard history';
                await reaches(keyboard, inputMethod, Clutter.KEY_BackSpace);
                await reaches(keyboard, inputMethod, Clutter.KEY_Escape);
                assert(inView() && target.isOpen, 'a key left the view');
                await compose(inputMethod, null);
                tapKey(keyboard, Clutter.KEY_BackSpace);
                await waitFor('Backspace to leave the view', () => !inView());
            });
        }),
    );
}

// Section 5.14: closing the popup while a word is composed leaves its entry able to take the
// focus, so the next opening types.
async function composingClose() {
    await withStandIn((inputMethod) =>
        withOpenPopup(async (target) => {
            await compose(inputMethod, COMPOSED);
            target.close();
        }),
    );
    await withOpenPopup(async () => {
        assert(global.stage.key_focus === entryText(), `the focus is on ${global.stage.key_focus}`);
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_a);
            await waitFor('the entry to take the letter', () => entryText().text === 'a');
        });
    });
}

export const inputMethodChecks = [
    ['composing-keeps-keys', composingKeepsKeys],
    ['composing-hands-back', composingHandsBack],
    ['composing-in-clipboard', composingInClipboard],
    ['composing-close', composingClose],
];
