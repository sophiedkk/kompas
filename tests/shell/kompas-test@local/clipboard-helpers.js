// Copying, the clipboard history and its view, for checks (docs/architecture.md section 13.2).

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {
    assert,
    kompas,
    logLines,
    searchFor,
    selectResult,
    setClipboard,
    settings,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withSetting,
    popupEntry,
} from './helpers.js';

export const MARK = 'zzclip';

export function keeper() {
    return kompas().stateObj.clipboard;
}

export function items() {
    return keeper().history.items;
}

export function shown(item) {
    return item.kind === 'text' ? item.text : `image ${item.width}x${item.height}`;
}

export function kept() {
    return items().map(shown).join(', ');
}

// The read starts inside the call that sets the clipboard, so none runs when none started.
export function settled() {
    return waitFor('the copy to be read', () => !keeper().reading);
}

export async function copy(text) {
    setClipboard(text);
    await settled();
}

export function setContent(type, bytes) {
    St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, type, bytes);
}

// The bytes a PNG starts with, for an image of `width` by `height`, padded to `size`.
export function png(width, height, size = 40) {
    const bytes = new Uint8Array(size);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
}

export async function copyContent(type, bytes) {
    setContent(type, bytes);
    await settled();
}

// Turns the history on while `body` runs; turning it off clears it and ends a pause. No log
// line of any check may carry what was copied.
export async function withHistory(body) {
    await withSetting(settings(), 'clipboard-history', new GLib.Variant('b', true), async () => {
        assert(keeper().watching && items().length === 0, `the history starts with ${kept()}`);
        await body();
    });
    assert(logLines(MARK) === 0, 'a log line holds copied text');
}

export const HISTORY_ID = 'command:clipboard-history';

export const HINT = 'Search clipboard history';

export function inView() {
    return popupEntry().hint_text === HINT;
}

// Runs the command from the normal search, so the popup is in the view.
export async function enterView(keyboard, target) {
    await searchFor(target, 'clipboard hist', HISTORY_ID);
    await selectResult(keyboard, target, HISTORY_ID);
    tapKey(keyboard, Clutter.KEY_Return);
    await waitFor('the clipboard view', () => inView() && popupEntry().get_text() === '');
    assert(target.isOpen, 'the popup closed');
}

export async function withView(body) {
    await withOpenPopup(async (target) => {
        await withKeyboard(async (keyboard) => {
            await enterView(keyboard, target);
            await body(target, keyboard);
        });
    });
}
