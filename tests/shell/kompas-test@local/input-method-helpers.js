// A stand-in input method, for checks (docs/architecture.md section 13.2).

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { findActor, waitFor } from './helpers.js';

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

export const entryText = () => findActor('kompas-entry').clutter_text;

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
