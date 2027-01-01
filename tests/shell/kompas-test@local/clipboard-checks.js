// The recording of the clipboard history (docs/architecture.md section 10.11) and its two
// commands (section 10.12). Every text and image here is invented, and only the clipboard of
// the headless shell is used.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GioUnix from 'gi://GioUnix';
import Meta from 'gi://Meta';
import St from 'gi://St';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';

import {
    KOMPAS_UUID,
    WINDOW_APP_ID,
    assert,
    childNamed,
    focusWindow,
    kompas,
    kompasLogLines,
    listed,
    logLines,
    requireTestWindows,
    rowFor,
    rowParts,
    searchFor,
    selectResult,
    setClipboard,
    setFixtureState,
    settings,
    tapKey,
    waitFor,
    waitForState,
    withKeyboard,
    withOpenPopup,
    withOsd,
    withSetting,
} from './helpers.js';
import { historyEntries } from './history-checks.js';
import { J, pressHotkey, withHotkeys } from './hotkey-checks.js';
import { withPrefsWindow } from './settings-checks.js';
import { snippetId, withSnippets } from './snippet-checks.js';

export const MARK = 'zzclip';
const HISTORY_ID = 'command:clipboard-history';
const CLEAR_ID = 'command:clear-clipboard';
const PAUSE_ID = 'command:pause-clipboard';
const PLAIN = 'text/plain;charset=utf-8';
const SECRET = 'x-kde-passwordManagerHint';
const TEXT_LIMIT = 1024 * 1024;
const IMAGE_LIMIT = 10 * 1024 * 1024;
const ITEM_LIMIT = 50;
// Past the 5 s after which Kompas gives a read up.
const READ_LIMIT_MS = 8000;

const TOO_LARGE = 'clipboard: a copy was too large to keep';
const NOT_UTF8 = 'clipboard: a text that is not UTF-8 was not kept';
const BAD_PNG = 'clipboard: an image with an unusable PNG header was not kept';
const HOLDS_NUL = 'clipboard: a text with a NUL byte was not kept';
const TIMED_OUT = 'clipboard: reading a copy timed out';
const FAILED = 'clipboard: reading a copy failed';

const REMOTE = 'org.gnome.Mutter.RemoteDesktop';
const REMOTE_PATH = '/org/gnome/Mutter/RemoteDesktop';
const SESSION = `${REMOTE}.Session`;

function selection() {
    return global.display.get_selection();
}

function call(path, interfaceName, method, parameters = null) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call_with_unix_fd_list(REMOTE, path, interfaceName, method, parameters, null, Gio.DBusCallFlags.NONE, -1, null, null, (connection, result) => {
            try {
                const [reply, fds] = connection.call_with_unix_fd_list_finish(result);
                resolve([reply.recursiveUnpack(), fds]);
            } catch (error) {
                reject(error);
            }
        });
    });
}

// An app whose selection offers any types and answers a read only when a check says so: Mutter's
// remote desktop clipboard (meta-clipboard-session.c, Mutter 51.2), in the headless shell only.
async function withApp(body) {
    const [[path]] = await call(REMOTE_PATH, REMOTE, 'CreateSession');
    const requests = [];
    const signal = Gio.DBus.session.signal_subscribe(null, SESSION, 'SelectionTransfer', path, null, Gio.DBusSignalFlags.NONE, (...args) => {
        const [, serial] = args.at(-1).recursiveUnpack();
        requests.push(serial);
    });
    await call(path, SESSION, 'EnableClipboard', new GLib.Variant('(a{sv})', [{}]));
    let owns = false;
    const app = {
        // Puts a selection of `types` on the clipboard.
        async offer(types = [PLAIN]) {
            const mimeTypes = { 'mime-types': new GLib.Variant('as', types) };
            const owners = [];
            const id = selection().connect('owner-changed', () => owners.push(true));
            try {
                requests.length = 0;
                await call(path, SESSION, 'SetSelection', new GLib.Variant('(a{sv})', [mimeTypes]));
                await waitFor('the invented app to own the clipboard', () => owners.length > 0);
                owns = true;
            } finally {
                selection().disconnect(id);
            }
        },
        // Waits for `count` reads, Kompas's first, and answers every one with `text`.
        async answer(text, count = 1) {
            await waitFor(`${count} reads of the invented app`, () => requests.length >= count);
            for (const serial of requests.splice(0)) {
                const [[handle], fds] = await call(path, SESSION, 'SelectionWrite', new GLib.Variant('(u)', [serial]));
                // Stolen, so no copy left in the list holds the pipe open.
                const fd = fds.steal_fds()[handle];
                const stream = new GioUnix.OutputStream({ fd, close_fd: true });
                try {
                    stream.write_all(new TextEncoder().encode(text), null);
                } catch (error) {
                    // A read that was cancelled has closed its end of the pipe.
                    if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.BROKEN_PIPE)) throw error;
                }
                stream.close(null);
                await call(path, SESSION, 'SelectionWriteDone', new GLib.Variant('(ub)', [serial, true]));
            }
        },
        async reads(count) {
            await waitFor(`${count} reads of the invented app`, () => requests.length >= count);
        },
        // As an app that quits: the clipboard has no owner, and its open reads fail.
        async quit() {
            owns = false;
            await call(path, SESSION, 'DisableClipboard');
        },
    };
    try {
        await body(app);
    } finally {
        Gio.DBus.session.signal_unsubscribe(signal);
        if (owns) await app.quit();
    }
}

export function keeper() {
    return kompas().stateObj.clipboard;
}

export function items() {
    return keeper().history.items;
}

function shown(item) {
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

function setContent(type, bytes) {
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

async function kompasModule(name) {
    return import(`${kompas().dir.get_uri()}/${name}`);
}

function waitOut(milliseconds) {
    const end = GLib.get_monotonic_time() + milliseconds * 1000;
    return waitFor(`${milliseconds} ms to pass`, () => GLib.get_monotonic_time() > end, milliseconds + 2000);
}

// Section 10.11: the setting is off by default, and then nothing is connected, read or kept,
// and the three commands of section 10.12 are not listed.
async function clipboardOff() {
    assert(!settings().get_boolean('clipboard-history'), 'the history is on by default');
    assert(!keeper().watching, 'Kompas follows copies while the setting is off');
    await withApp(async (app) => {
        await app.offer();
        assert(!keeper().reading && items().length === 0, `kept ${kept()}`);
        // The one read is Mutter's own, which keeps a copy for when the app quits.
        await app.answer(`${MARK} while off`);
        await waitOut(100);
    });
    assert(items().length === 0, `kept ${kept()}`);
    await withOpenPopup(async (target) => {
        target.setQuery('clipboard');
        await waitOut(200);
        assert([HISTORY_ID, CLEAR_ID, PAUSE_ID].every((id) => !target.resultIds.includes(id)), listed(target));
    });
}

// Section 10.11: texts and PNG images are kept, newest first, and an equal copy moves to the
// top with its id.
async function clipboardKeeps() {
    await withHistory(async () => {
        await copy(`${MARK} first`);
        await copyContent('image/png', png(3, 2));
        await copy(`${MARK} second`);
        assert(kept() === `${MARK} second, image 3x2, ${MARK} first`, `kept ${kept()}`);
        const ids = items().map((item) => item.id);
        assert(ids.every((id) => /^clip:\d+$/.test(id)) && new Set(ids).size === 3, ids.join());
        await copy(`${MARK} first`);
        assert(kept() === `${MARK} first, ${MARK} second, image 3x2`, `after a text again: ${kept()}`);
        await copyContent('image/png', png(3, 2));
        assert(kept() === `image 3x2, ${MARK} first, ${MARK} second`, `after an image again: ${kept()}`);
        assert(items()[0].id === ids[1] && items().length === 3, 'the image is a new item');
    });
}

// Section 10.11: one type is read, a text type before PNG, and no other type is kept.
async function clipboardTypes() {
    await withHistory(async () => {
        await withApp(async (app) => {
            for (const type of ['UTF8_STRING', 'text/plain']) {
                await app.offer(['text/html', type]);
                await app.answer(`${MARK} as ${type}`);
                await settled();
                assert(shown(items()[0]) === `${MARK} as ${type}`, `${type}: kept ${kept()}`);
            }
            await app.offer(['image/png', PLAIN]);
            await app.answer(`${MARK} text before image`);
            await settled();
            assert(shown(items()[0]) === `${MARK} text before image`, `kept ${kept()}`);
            await app.offer(['image/jpeg', 'text/uri-list']);
            assert(!keeper().reading, 'a type Kompas does not keep is read');
            assert(items().length === 3, `kept ${kept()}`);
        });
    });
}

// Section 10.11: a copy marked as secret, one made while a listed app has the focus and one
// made while paused are not read.
async function clipboardSkips() {
    await withHistory(async () => {
        await withApp(async (app) => {
            await app.offer([PLAIN, SECRET]);
            assert(!keeper().reading, 'a secret is read');
            await app.answer(`${MARK} secret`);
            await waitOut(100);
            assert(items().length === 0, `kept ${kept()}`);
        });
        const { alpha } = await requireTestWindows();
        await focusWindow(alpha);
        await withSetting(settings(), 'clipboard-skip-apps', new GLib.Variant('as', [WINDOW_APP_ID]), async () => {
            await copy(`${MARK} from a listed app`);
            assert(items().length === 0, `kept ${kept()}`);
        });
        await copy(`${MARK} after the list`);
        keeper().history.paused = true;
        await copy(`${MARK} while paused`);
        keeper().history.paused = false;
        await copy(`${MARK} resumed`);
        assert(kept() === `${MARK} resumed, ${MARK} after the list`, `kept ${kept()}`);
    });
}

// Section 10.11: what Kompas writes of a snippet or an image of the history is not recorded,
// by Copy, Paste or a hotkey's paste, while its other copies are.
async function clipboardOwnItems() {
    const { setClipboard: write } = await kompasModule('clipboard.js');
    const { SnippetSource } = await kompasModule('sources/snippets.js');
    const { PasteBack } = await kompasModule('paste-back.js');
    const id = snippetId('clip-own');
    await withSnippets([['clip-own', 'Invented own', `${MARK} snippet`]], () =>
        withHistory(async () => {
            const paster = new PasteBack();
            try {
                const context = { pasteBack: (content, options) => paster.paste(null, content, options) };
                const { item } = new SnippetSource(settings()).resolve(id);
                for (const action of ['copy', 'paste']) {
                    item.activate(action, context);
                    assert(!keeper().reading && items().length === 0, `${action} of a snippet: ${kept()}`);
                }
                item.activate('paste', { pasteBack: (content, options) => paster.pasteWhenReleased(null, content, options) });
                assert(!keeper().reading && items().length === 0, `a hotkey's paste: ${kept()}`);
                write(new GLib.Bytes(png(5, 5)));
                assert(!keeper().reading && items().length === 0, `an image of Kompas: ${kept()}`);
            } finally {
                paster.destroy();
            }
            write(`${MARK} another copy`);
            await settled();
            assert(kept() === `${MARK} another copy`, `kept ${kept()}`);
        }),
    );
}

// Section 10.11: the copy Mutter makes for an app that quit is dropped, because it has lost the
// secret mark, while another memory source, as a screenshot's, is kept.
async function clipboardOwnerQuits() {
    await withHistory(async () => {
        const owners = [];
        const id = selection().connect('owner-changed', (_selection, _type, source) => owners.push(source));
        try {
            await withApp(async (app) => {
                await app.offer([PLAIN, SECRET]);
                await app.answer(`${MARK} secret of an app that quits`);
                // Mutter's copy is ready once its read finished, a few idles later.
                await waitOut(200);
                owners.length = 0;
                await app.quit();
                await waitFor('Mutter to own the copy', () => owners.some((owner) => owner instanceof Meta.SelectionSourceMemory));
            });
            await settled();
            await waitOut(100);
            assert(items().length === 0, `kept ${kept()}`);
        } finally {
            selection().disconnect(id);
        }
        await waitOut(100);
        await copyContent('image/png', png(7, 4));
        assert(kept() === 'image 7x4', `the screenshot: ${kept()}`);
    });
}

async function refused(line, what, run) {
    const before = kompasLogLines(line);
    await run();
    await settled();
    await waitFor(`a log line for ${what}`, () => kompasLogLines(line) === before + 1);
    assert(items().length === 1, `${what} was kept: ${items().length} items`);
}

// Section 10.11: a text over 1 MiB, an image over 10 MiB, bytes that are not UTF-8, a NUL, a PNG with
// an unusable header and a blank text are dropped, and a read that fails is logged.
async function clipboardRefused() {
    await withHistory(async () => {
        await copy('x'.repeat(TEXT_LIMIT));
        assert(items().length === 1 && items()[0].bytes === TEXT_LIMIT, 'a text of 1 MiB was not kept');
        await refused(TOO_LARGE, 'a large text', () => setClipboard('y'.repeat(TEXT_LIMIT + 1)));
        await refused(TOO_LARGE, 'a large image', () => setContent('image/png', png(1, 1, IMAGE_LIMIT + 1)));
        await refused(NOT_UTF8, 'bad text', () => setContent(PLAIN, new Uint8Array([0x7a, 0xff, 0xfe])));
        await refused(HOLDS_NUL, 'a text with a NUL', () => setContent(PLAIN, new TextEncoder().encode(`${MARK} cut\0off`)));
        await refused(BAD_PNG, 'a bad PNG', () => setContent('image/png', new TextEncoder().encode(`${MARK} is no PNG, only text padded to length`)));
        await refused(BAD_PNG, 'too many pixels', () => setContent('image/png', png(10000, 5001)));
        await withApp(async (app) => {
            await refused(FAILED, 'a failed read', async () => {
                await app.offer();
                await app.reads(1);
                await app.quit();
            });
        });
        await copy('  \n\t ');
        await withApp(async (app) => {
            await app.offer();
            await app.answer('');
            await settled();
        });
        assert(items().length === 1, `a blank text was kept: ${items().length} items`);
    });
}

// A read that was given up is ignored when its answer still comes, after `give` gave it up.
async function givenUp(app, what, give) {
    await app.offer();
    await app.reads(1);
    assert(keeper().reading, `${what}: no read runs`);
    await give();
    await app.answer(`${MARK} late, ${what}`);
    await waitOut(200);
    assert(!kept().includes('late'), `${what}: the late answer was kept`);
}

// Section 10.11: a source that does not answer is given up by a new copy, after 5 s, by
// disable() and by Clear, and what it sends afterwards is not kept.
async function clipboardStalled() {
    const stateObj = kompas().stateObj;
    await withHistory(async () => {
        await withApp(async (app) => {
            await givenUp(app, 'a new copy', () => copy(`${MARK} newer`));
            assert(kept() === `${MARK} newer`, `kept ${kept()}`);

            const before = kompasLogLines(TIMED_OUT);
            await givenUp(app, '5 s', async () => {
                await waitOut(1000);
                assert(keeper().reading, 'the read was given up early');
                await waitFor('the read to time out', () => !keeper().reading, READ_LIMIT_MS);
                await waitFor('a log line for the timeout', () => kompasLogLines(TIMED_OUT) === before + 1);
            });
            await givenUp(app, 'disable()', async () => {
                stateObj.disable();
                try {
                    assert(!keeper().watching && !keeper().reading, 'disable() left the watcher or the read');
                } finally {
                    stateObj.enable();
                }
            });
            await givenUp(app, 'Clear', async () => {
                keeper().clear();
                assert(!keeper().reading && items().length === 0, 'clearing left a read that would add to it');
            });
            assert(kompasLogLines(TIMED_OUT) === before + 1, 'a cancelled read was reported as timed out');
        });
    });
}

// Section 10.11: the 51st copy drops the oldest.
async function clipboardCount() {
    await withHistory(async () => {
        for (let number = 0; number <= ITEM_LIMIT; number++) await copy(`${MARK} ${number}`);
        assert(items().length === ITEM_LIMIT, `${items().length} items`);
        const ends = [shown(items()[0]), shown(items().at(-1))];
        assert(ends.join() === `${MARK} ${ITEM_LIMIT},${MARK} 1`, ends.join());
    });
}

// Section 10.11: turning the setting off clears the items and the pause at once, or at the
// next enable() when it went off while Kompas was disabled.
async function clipboardSettingOff() {
    const stateObj = kompas().stateObj;
    for (const whileDisabled of [false, true]) {
        await withHistory(async () => {
            await copy(`${MARK} to be cleared`);
            keeper().history.paused = true;
            if (whileDisabled) stateObj.disable();
            try {
                settings().set_boolean('clipboard-history', false);
                if (whileDisabled) assert(items().length === 1, 'a disabled Kompas reacted to the setting');
            } finally {
                if (whileDisabled) stateObj.enable();
            }
            assert(items().length === 0 && !keeper().history.paused, `left ${kept()}`);
            assert(!keeper().watching, 'Kompas still follows copies');
        });
    }
}

// Section 10.11: a screen lock's disable() and enable() on the same Extension object keep the
// items and the pause, and nothing is recorded in between.
async function clipboardSurvivesLock() {
    const stateObj = kompas().stateObj;
    await withHistory(async () => {
        await copy(`${MARK} before the lock`);
        keeper().history.paused = true;
        stateObj.disable();
        try {
            assert(!keeper().watching, 'the watcher survived disable()');
            setClipboard(`${MARK} during the lock`);
            assert(!keeper().reading, 'a disabled Kompas reads a copy');
        } finally {
            stateObj.enable();
        }
        assert(kept() === `${MARK} before the lock` && keeper().history.paused, `kept ${kept()}`);
        keeper().history.paused = false;
        await copy(`${MARK} after the lock`);
        assert(kept() === `${MARK} after the lock, ${MARK} before the lock`, `kept ${kept()}`);
    });
}

// Section 10.11: turning Kompas off clears the items and the pause.
async function clipboardTurnedOff() {
    await withHistory(async () => {
        await copy(`${MARK} before turning off`);
        const clipboard = keeper();
        clipboard.history.paused = true;
        try {
            await setFixtureState(KOMPAS_UUID, false);
            assert(clipboard.history.items.length === 0 && !clipboard.history.paused, 'turning Kompas off kept the history');
            assert(!clipboard.watching, 'the watcher survived');
        } finally {
            if (kompas().state !== ExtensionState.ACTIVE) await setFixtureState(KOMPAS_UUID, true);
            await waitForState('active again', ExtensionState.ACTIVE);
        }
    });
}

async function runCommand(id, query) {
    await withOpenPopup(async (target) => {
        await searchFor(target, query, id);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, id);
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('Enter to close the popup', () => !target.isOpen);
        });
    });
}

async function pauseRow(badge, line) {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'pause clip', PAUSE_ID);
        const text = childNamed(rowFor(target, PAUSE_ID), 'kompas-row-badge')?.text;
        assert(text === badge, `the badge reads ${text}`);
        assert(rowParts(target, PAUSE_ID).description === line, `line 2 is ${rowParts(target, PAUSE_ID).description}`);
    });
}

// Section 10.12: Pause Clipboard History switches the pause with a badge and an OSD, and Clear
// empties the history with an OSD. Neither pick of Clear is recorded.
async function clipboardCommandsRun() {
    await withHistory(async () => {
        await copy(`${MARK} to clear`);
        await pauseRow('Off', 'Turn on');
        await withOsd('Clipboard history paused', 'media-playback-pause-symbolic', () => runCommand(PAUSE_ID, 'pause clip'));
        assert(keeper().history.paused, 'not paused');
        await pauseRow('On', 'Turn off');
        await withOsd('Clipboard history resumed', 'media-playback-pause-symbolic', () => runCommand(PAUSE_ID, 'pause clip'));
        assert(!keeper().history.paused, 'still paused');
        await withOpenPopup(async (target) => {
            await searchFor(target, 'clear clip', CLEAR_ID);
            assert(rowParts(target, CLEAR_ID).description === 'Removes every item', rowParts(target, CLEAR_ID).description);
        });
        await withOsd('Clipboard history cleared', 'edit-clear-all-symbolic', () => runCommand(CLEAR_ID, 'clear clip'));
        assert(items().length === 0, `left ${kept()}`);
        await waitFor('the pause to be recorded', () => historyEntries().some((entry) => entry.id === PAUSE_ID));
        assert(!historyEntries().some((entry) => entry.id === CLEAR_ID), 'Clear was recorded');
    });
}

// Section 10.12: both commands run by hotkey with the popup closed, and only while the setting
// is on.
async function clipboardHotkeys() {
    // The slot stays bound until the OSD shows that the key press arrived.
    const press = (id, label, icon) =>
        withHotkeys([[1, id, 'Invented command', J]], () =>
            withOsd(label, icon, () => withKeyboard(async (keyboard) => pressHotkey(keyboard, J))),
        );
    await withHistory(async () => {
        await copy(`${MARK} for a hotkey`);
        await press(PAUSE_ID, 'Clipboard history paused', 'media-playback-pause-symbolic');
        assert(keeper().history.paused, 'not paused');
        await press(CLEAR_ID, 'Clipboard history cleared', 'edit-clear-all-symbolic');
        assert(items().length === 0 && keeper().history.paused, 'Clear left items or ended the pause');
    });
    for (const id of [PAUSE_ID, CLEAR_ID]) {
        await press(id, "This shortcut's result is no longer available", 'input-keyboard-symbolic');
    }
}

// Section 10.11: the preferences window loads with the switch on and apps to skip, one of them
// not installed.
async function clipboardPreferences() {
    const apps = new GLib.Variant('as', [WINDOW_APP_ID, 'local.kompas.Removed.desktop']);
    await withSetting(settings(), 'clipboard-skip-apps', apps, () =>
        withHistory(() => withPrefsWindow(() => {})),
    );
}

export const clipboardChecks = [
    ['clipboard-off', clipboardOff],
    ['clipboard-keeps', clipboardKeeps],
    ['clipboard-types', clipboardTypes],
    ['clipboard-skips', clipboardSkips],
    ['clipboard-own-items', clipboardOwnItems],
    ['clipboard-owner-quits', clipboardOwnerQuits],
    ['clipboard-refused', clipboardRefused],
    ['clipboard-stalled', clipboardStalled],
    ['clipboard-count', clipboardCount],
    ['clipboard-setting-off', clipboardSettingOff],
    ['clipboard-survives-lock', clipboardSurvivesLock],
    ['clipboard-turned-off', clipboardTurnedOff],
    ['clipboard-commands', clipboardCommandsRun],
    ['clipboard-hotkeys', clipboardHotkeys],
    ['clipboard-preferences', clipboardPreferences],
];
