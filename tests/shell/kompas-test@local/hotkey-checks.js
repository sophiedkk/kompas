// Hotkeys (docs/architecture.md section 10.10). Every name, address and text here is invented.
// The hotkeys use Ctrl+Super with J and K, which GNOME binds to nothing.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { CAFFEINE_ID, whileDisabled, withSessionManager } from './caffeine-checks.js';
import {
    APP_ID,
    HISTORY_PATH,
    KOMPAS_UUID,
    LAUNCH_ID,
    LAUNCH_MARKER,
    PREFS_LIMIT_MS,
    THROW_MARKER,
    assert,
    childNamed,
    click,
    clipboardHolds,
    closePrefsWindows,
    findActor,
    findActors,
    focusWindow,
    idle,
    kompas,
    kompasLogLines,
    logLines,
    movePointer,
    passDisplay,
    popup,
    prefsWindows,
    requireTestWindows,
    searchFor,
    selectResult,
    sendKey,
    setColorScheme,
    settings,
    tapKey,
    waitFor,
    withCopiedMessage,
    withKeyboard,
    withOpenPopup,
    withOsd,
    withPointer,
    withSetting,
    withoutOsd,
} from './helpers.js';
import { historyEntries } from './history-checks.js';
import { PASTE_ENTRY_APP, PASTE_ENTRY_FILE, arrives, clearPasteEntryFile, hasSeatKeyboard, withPasteTarget } from './paste-checks.js';
import { COMMANDS, withPower } from './power-checks.js';
import { linkId } from './quick-link-checks.js';
import { AIRPLANE, BLUETOOTH, withRadios } from './radio-helpers.js';
import { withPrefsWindow } from './settings-checks.js';
import { assertInventedHandler, forgetOpened, opened } from './web-checks.js';
import { WIFI_ID, withNetworkManager } from './wifi-checks.js';

const APP_NAME = 'Kompas Test App';
const LINK = 'https://hotkeyed.invalid/';
const GONE_LABEL = "This shortcut's result is no longer available";
const GONE_ICON = 'input-keyboard-symbolic';
const SET_ALIAS = 'Set Alias…';
const SET_HOTKEY = 'Set Hotkey…';
const HELD_LINE = 'paste back: a modifier key stayed down';
const MODE_LINE = 'paste back: the shell left its normal mode';
const SLOT_COUNT = 10;
// Shorter than the limit of 1 s that a hotkey's paste waits for the modifiers.
const SEEN_WAITING_MS = 300;
const PAST_LIMIT_MS = 1300;

const slotKey = (number) => `kompas-hotkey-${number}`;

// A key of the hotkeys: its keyval, its xkb keycode (linux/input-event-codes.h plus 8) and the
// accelerator it makes with Ctrl and Super.
export const J = { keyval: Clutter.KEY_j, keycode: 36 + 8, keys: '<Control><Super>j' };
const K = { keyval: Clutter.KEY_k, keycode: 37 + 8, keys: '<Control><Super>k' };
const CTRL_SUPER = Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD4_MASK;

function stored() {
    return settings().get_value('hotkeys').deepUnpack();
}

function setHotkeys(entries) {
    settings().set_value('hotkeys', new GLib.Variant('a(sss)', entries));
}

function resolvesAs(key) {
    return global.display.get_keybinding_action(key.keycode, CTRL_SUPER);
}

// NOTE: docs/architecture.md section 13.2: Mutter rebuilds its binding table on an idle, so a
// press right after a slot changed finds no handler.
function waitForBinding(key, live = true) {
    return waitFor(`${key.keys} to be ${live ? 'bound' : 'free'}`, () => (resolvesAs(key) !== Meta.KeyBindingAction.NONE) === live);
}

function clearSlots() {
    for (let number = 1; number <= SLOT_COUNT; number++) settings().reset(slotKey(number));
    settings().reset('hotkeys');
}

// Binds each [slot number, id, name, key] while `body` runs, then empties every slot.
export async function withHotkeys(hotkeys, body) {
    try {
        setHotkeys(hotkeys.map(([number, id, name]) => [slotKey(number), id, name]));
        for (const [number, , , key] of hotkeys) settings().set_strv(slotKey(number), [key.keys]);
        for (const [, , , key] of hotkeys) await waitForBinding(key);
        await body();
    } finally {
        clearSlots();
        for (const key of [J, K]) await waitForBinding(key, false);
    }
}

function holdSuper(keyboard) {
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
}

function releaseSuper(keyboard) {
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
}

function ctrlTap(keyboard, keyval) {
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, keyval);
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
}

export function pressHotkey(keyboard, key) {
    holdSuper(keyboard);
    ctrlTap(keyboard, key.keyval);
    releaseSuper(keyboard);
}

// Waits `milliseconds` for something that must not happen.
function waitOut(milliseconds) {
    const end = GLib.get_monotonic_time() + milliseconds * 1000;
    return waitFor(`${milliseconds} ms to pass`, () => GLib.get_monotonic_time() > end, milliseconds + 2000);
}

function launched() {
    return GLib.file_test(LAUNCH_MARKER, GLib.FileTest.EXISTS);
}

function forgetLaunch() {
    if (launched()) Gio.File.new_for_path(LAUNCH_MARKER).delete(null);
}

function launchHotkey() {
    return [1, LAUNCH_ID, 'Kompas Launch App', J];
}

// Section 10.10: a hotkey runs the default action of its app with the popup closed, also in the
// overview, which closes.
async function hotkeyRunsApp() {
    await withHotkeys([launchHotkey()], () =>
        withKeyboard(async (keyboard) => {
            for (const inOverview of [false, true]) {
                forgetLaunch();
                if (inOverview) {
                    Main.overview.show();
                    await waitFor('the overview to show', () => Main.overview.visible && !Main.overview.animationInProgress);
                }
                pressHotkey(keyboard, J);
                await waitFor(`the app to launch${inOverview ? ' from the overview' : ''}`, launched);
                await waitFor('the overview to hide', () => !Main.overview.visible);
                assert(!popup().isOpen, 'the hotkey opened the popup');
            }
            forgetLaunch();
        }),
    );
}

// Runs `body` with the calls that start or raise an app recorded and not made. The array it gets
// holds the name of each call.
async function withRecordedLaunches(body) {
    const proto = Shell.App.prototype;
    const originals = { activate: proto.activate, open_new_window: proto.open_new_window };
    const calls = [];
    try {
        for (const name of Object.keys(originals)) proto[name] = () => calls.push(name);
        await body(calls);
    } finally {
        Object.assign(proto, originals);
    }
}

// Section 10.10: a hotkey does nothing while the popup is open.
async function hotkeyPopupOpen() {
    forgetLaunch();
    await withHotkeys([launchHotkey()], () =>
        withOpenPopup(async (target) => {
            // The app writes its marker from its own process, so the shell's calls decide.
            await withRecordedLaunches(async (calls) => {
                await withKeyboard(async (keyboard) => {
                    pressHotkey(keyboard, J);
                    // A key sent after the hotkey reaches the entry, so the hotkey was delivered.
                    tapKey(keyboard, Clutter.KEY_q);
                    const entry = findActor('kompas-entry');
                    await waitFor('the entry to read q', () => entry.text === 'q');
                });
                assert(calls.length === 0, `a hotkey ran while the popup was open: ${calls.join(', ')}`);
            });
            assert(target.isOpen, 'the hotkey closed the popup');
            assert(!launched(), 'the app launched while the popup was open');
        }),
    );
}

// Section 10.10: a hotkey opens a quick link, and the history gets no pick for it.
async function hotkeyNotRecorded() {
    assertInventedHandler();
    forgetOpened();
    const address = `${LINK}page`;
    const id = linkId(address);
    await withSetting(settings(), 'quick-links', new GLib.Variant('a(sss)', [['Zqhot Invented', '', address]]), () =>
        withHotkeys([[1, id, 'Zqhot Invented', J]], async () => {
            await withKeyboard(async (keyboard) => pressHotkey(keyboard, J));
            await waitFor('the invented handler to get the address', () => opened().join() === address);
            forgetOpened();
            // A later pick saves the file, with every pick made before it. No other check picks
            // under this query, so an earlier save that is still being written cannot pass for it.
            const query = 'kompas test ap';
            await withOpenPopup(async (target) => {
                await searchFor(target, query, APP_ID);
                await withKeyboard(async (keyboard) => {
                    await selectResult(keyboard, target, APP_ID);
                    tapKey(keyboard, Clutter.KEY_Return);
                });
                await waitFor('the popup to close after Enter', () => !target.isOpen);
            });
            await waitFor('the history to hold the later pick', () => historyEntries().some((entry) => entry.id === APP_ID && entry.prefix === query));
            const [, bytes] = GLib.file_get_contents(HISTORY_PATH);
            assert(!new TextDecoder().decode(bytes).includes(id), 'the history holds the hotkey');
        }),
    );
    const app = Shell.AppSystem.get_default().lookup_app(APP_ID);
    app.request_quit();
}

// Section 10.10: an id that resolves to nothing, and a slot without an entry, show the OSD.
async function hotkeyGone() {
    await withHotkeys([[1, 'kompas-gone.desktop', 'Invented Gone App', J]], () =>
        withKeyboard(async (keyboard) => {
            await withOsd(GONE_LABEL, GONE_ICON, () => pressHotkey(keyboard, J));
            settings().set_strv(slotKey(2), [K.keys]);
            await waitForBinding(K);
            await withOsd(GONE_LABEL, GONE_ICON, () => pressHotkey(keyboard, K));
        }),
    );
}

// Section 10.10: the shell skips an entry that breaks a rule and logs a count, never a value.
async function hotkeyInvalidSkipped() {
    forgetLaunch();
    const line = 'hotkeys: skipped 2 invalid hotkeys';
    const before = kompasLogLines(line);
    await withHotkeys([launchHotkey()], async () => {
        setHotkeys([
            ['kompas-zzsecret', LAUNCH_ID, 'Zzsecret slot'],
            [slotKey(2), '', 'Zzsecret no id'],
            [slotKey(1), LAUNCH_ID, 'Kompas Launch App'],
        ]);
        await withKeyboard(async (keyboard) => pressHotkey(keyboard, J));
        await waitFor('the valid hotkey to launch the app', launched);
    });
    forgetLaunch();
    await waitFor('a log line for the skipped hotkeys', () => kompasLogLines(line) === before + 1);
    assert(logLines('zzsecret') + logLines('Zzsecret') === 0, 'a log line holds a value of the setting');
}

// Presses the hotkey of `id` in slot 1 and waits for `done`.
async function runsByHotkey(id, description, done) {
    await withHotkeys([[1, id, 'Invented command', J]], async () => {
        await withKeyboard(async (keyboard) => pressHotkey(keyboard, J));
        await waitFor(description, done, PREFS_LIMIT_MS);
    });
}

async function waitListed(query, id) {
    await withOpenPopup((target) => searchFor(target, query, id));
}

// Section 10.10: dark style, preferences, caffeine and Wi-Fi resolve with the popup closed.
async function hotkeyCommands() {
    const scheme = () => new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' }).get_string('color-scheme');
    const old = scheme();
    await setColorScheme('default');
    try {
        await runsByHotkey('command:dark-style', 'dark style to turn on', () => scheme() === 'prefer-dark');
    } finally {
        await setColorScheme(old);
    }
    await passDisplay(Gio.DBus.session);
    try {
        await runsByHotkey('command:preferences', 'the preferences window', () => prefsWindows().length > 0);
    } finally {
        await closePrefsWindows();
    }
    await withSessionManager({}, async (fake) => {
        await waitListed('caffeine', CAFFEINE_ID);
        await runsByHotkey(CAFFEINE_ID, 'an Inhibit call', () => fake.inhibits.length === 1);
    });
    await withNetworkManager({ enabled: false }, async (fake) => {
        await waitListed('wi-fi', WIFI_ID);
        await runsByHotkey(WIFI_ID, 'a write of WirelessEnabled', () => fake.sets.length === 1);
    });
}

// Section 10.10: airplane mode and Bluetooth resolve with the popup closed.
async function hotkeyRadios() {
    for (const command of [AIRPLANE, BLUETOOTH]) {
        await withRadios({}, async ({ writes }) => {
            await waitListed(command.query, command.id);
            await runsByHotkey(command.id, `a write for ${command.name}`, () => writes.length > 0);
        });
    }
}

// Section 10.10: each power command resolves with the popup closed, against the fakes only.
async function hotkeyPower() {
    await withPower({}, async (fake) => {
        for (const command of COMMANDS) {
            await waitListed(command.query, command.id);
            const calls = () => fake.power.calls.filter(([method]) => method === command.method).length;
            const before = calls();
            await withHotkeys([[1, command.id, command.name, J]], async () => {
                fake.verify();
                await withKeyboard(async (keyboard) => pressHotkey(keyboard, J));
                await waitFor(`the ${command.method} call`, () => calls() === before + 1);
            });
        }
    });
}

function snippetHotkey(number, snippet, key) {
    return [number, `snippet:${snippet}`, snippet, key];
}

// Runs `body` with two invented snippets, their hotkeys on J and K, a stand-in for the desktop's
// keyboard, and a text entry that has the focus. `body` gets the keyboard and the entry's window.
async function withSnippetHotkeys(body) {
    clearPasteEntryFile();
    const snippets = new GLib.Variant('a(sss)', [
        ['zq-one', 'zq-one', 'Invented first text'],
        ['zq-two', 'zq-two', 'Invented second text'],
    ]);
    await withSetting(settings(), 'snippets', snippets, () =>
        withHotkeys([snippetHotkey(1, 'zq-one', J), snippetHotkey(2, 'zq-two', K)], () =>
            withKeyboard(async (keyboard) => {
                await waitFor('a keyboard on the seat', hasSeatKeyboard);
                await withPasteTarget(PASTE_ENTRY_APP, (window) => body(keyboard, window));
            }),
        ),
    );
}

function entryText() {
    if (!GLib.file_test(PASTE_ENTRY_FILE, GLib.FileTest.EXISTS)) return '';
    const [, bytes] = GLib.file_get_contents(PASTE_ENTRY_FILE);
    return new TextDecoder().decode(bytes);
}

// Presses the hotkey on `key` and keeps Super down, as a user who lets go of it last.
function pressKeepingSuper(keyboard, key) {
    holdSuper(keyboard);
    ctrlTap(keyboard, key.keyval);
}

// Section 10.10: the paste of a hotkey waits until Super is up, then the text arrives.
async function hotkeyPasteWaits() {
    await withSnippetHotkeys(async (keyboard) => {
        pressKeepingSuper(keyboard, J);
        await waitOut(SEEN_WAITING_MS);
        assert(entryText() === '', `"${entryText()}" arrived while Super was down`);
        releaseSuper(keyboard);
        await arrives(PASTE_ENTRY_FILE, '', 'Invented first text');
    });
}

// Section 10.10: a paste from the overview waits for the overview to close.
async function hotkeyPasteFromOverview() {
    await withSnippetHotkeys(async (keyboard) => {
        try {
            Main.overview.show();
            await waitFor('the overview to show', () => Main.overview.visible && !Main.overview.animationInProgress);
            pressHotkey(keyboard, J);
            await arrives(PASTE_ENTRY_FILE, '', 'Invented first text');
        } finally {
            Main.overview.hide();
            await waitFor('the overview to hide', () => !Main.overview.visible);
        }
    });
}

// Section 10.10: after 1 s with Super down the paste gives up, says the text is copied and logs
// why without the text.
async function hotkeyPasteLimit() {
    const before = kompasLogLines(HELD_LINE);
    await withSnippetHotkeys(async (keyboard) => {
        try {
            await withCopiedMessage('Invented first text', () => pressKeepingSuper(keyboard, J));
        } finally {
            releaseSuper(keyboard);
        }
        await waitOut(SEEN_WAITING_MS);
        assert(entryText() === '', 'the text was sent after the limit');
    });
    assert(kompasLogLines(HELD_LINE) === before + 1, 'the reason is not logged once');
    assert(logLines('Invented first text') === 0, 'a log line holds the text');
}

// Holds Super after the hotkey of the first snippet, runs `cancel` while it waits, releases
// Super and asserts that nothing arrives, no message shows and the paste back logs nothing. The
// log line stays, where a message hides again.
async function assertCancelled(keyboard, cancel) {
    const before = kompasLogLines('paste back');
    await withoutOsd(async () => {
        pressKeepingSuper(keyboard, J);
        await waitOut(SEEN_WAITING_MS);
        await cancel(async () => {
            releaseSuper(keyboard);
            await waitOut(PAST_LIMIT_MS);
        });
        const lines = kompasLogLines('paste back') - before;
        assert(lines === 0, `the cancelled paste logged ${lines} lines`);
    });
    assert(entryText() === '', `"${entryText()}" arrived after the wait was cancelled`);
}

// Section 10.10: opening the popup and disable() cancel the wait.
async function hotkeyPasteCancelled() {
    await withSnippetHotkeys(async (keyboard) => {
        await assertCancelled(keyboard, async (release) => {
            popup().open();
            await waitFor('the popup to open', () => popup().isOpen);
            try {
                await release();
            } finally {
                popup().close();
            }
        });
        await waitFor('the popup to close', () => !popup().isOpen);
        await assertCancelled(keyboard, (release) => whileDisabled(release));
    });
}

// Section 10.10: a second hotkey cancels the wait of the first, so only its text arrives.
async function hotkeyPasteSecond() {
    await withSnippetHotkeys(async (keyboard) => {
        pressKeepingSuper(keyboard, J);
        await waitOut(SEEN_WAITING_MS);
        ctrlTap(keyboard, K.keyval);
        // The seat state is ahead of the shell's key events, so Super goes up only once the
        // second hotkey ran.
        await clipboardHolds('Invented second text');
        releaseSuper(keyboard);
        await arrives(PASTE_ENTRY_FILE, '', 'Invented second text');
        await waitOut(PAST_LIMIT_MS);
        assert(entryText() === 'Invented second text', `"${entryText()}" arrived`);
    });
}

// Section 10.10: no key is sent when the shell left its normal mode during the wait.
async function hotkeyPasteWrongMode() {
    const before = kompasLogLines(MODE_LINE);
    await withSnippetHotkeys(async (keyboard) => {
        const actor = new St.Widget({ reactive: true });
        Main.layoutManager.uiGroup.add_child(actor);
        let grab = null;
        try {
            await withCopiedMessage('Invented first text', async () => {
                pressKeepingSuper(keyboard, J);
                await waitOut(SEEN_WAITING_MS);
                grab = Main.pushModal(actor, { actionMode: Shell.ActionMode.SYSTEM_MODAL });
                releaseSuper(keyboard);
            });
        } finally {
            if (grab !== null) Main.popModal(grab);
            actor.destroy();
        }
        await waitOut(SEEN_WAITING_MS);
        assert(entryText() === '', `"${entryText()}" arrived`);
    });
    assert(kompasLogLines(MODE_LINE) === before + 1, 'the reason is not logged once');
}

// Section 10.10: a slot that changes applies at once, and an emptied slot frees its keys.
async function hotkeyChangesApply() {
    forgetLaunch();
    await withHotkeys([launchHotkey()], () =>
        withKeyboard(async (keyboard) => {
            settings().set_strv(slotKey(1), [K.keys]);
            await waitForBinding(K);
            await waitForBinding(J, false);
            pressHotkey(keyboard, K);
            await waitFor('the new keys to launch the app', launched);
            forgetLaunch();
            settings().set_strv(slotKey(1), []);
            await waitForBinding(K, false);
        }),
    );
}

// Section 4.2: disable() releases all ten slots, and enable() takes them again.
async function hotkeyDisableReleases() {
    await withHotkeys([launchHotkey()], async () => {
        await whileDisabled(async () => {
            await waitForBinding(J, false);
            for (let number = 1; number <= SLOT_COUNT; number++) {
                const name = slotKey(number);
                const allowed = Main.wm._allowedKeybindings[name] ?? Shell.ActionMode.NONE;
                assert(allowed === Shell.ActionMode.NONE, `${name} is still allowed after disable`);
                // Mutter refuses a name it still holds, so a successful add proves the removal.
                const probe = Main.wm.addKeybinding(name, kompas().stateObj.getSettings(), Meta.KeyBindingFlags.NONE, Shell.ActionMode.NONE, () => {});
                assert(probe !== Meta.KeyBindingAction.NONE, `Mutter still holds ${name} after disable`);
                Main.wm.removeKeybinding(name);
            }
        });
        await waitForBinding(J);
    });
}

// Section 4.7: an action that throws is contained and logged without its message.
async function hotkeyActionThrows() {
    const line = `activating ${LAUNCH_ID} failed: Error`;
    const before = kompasLogLines(line);
    const original = Shell.App.prototype.activate;
    Shell.App.prototype.activate = () => {
        throw new Error(THROW_MARKER);
    };
    try {
        await withHotkeys([launchHotkey()], async () => {
            await withKeyboard(async (keyboard) => pressHotkey(keyboard, J));
            await waitFor('the failed action to be logged', () => kompasLogLines(line) === before + 1);
        });
    } finally {
        Shell.App.prototype.activate = original;
    }
    assert(logLines('[Kompas]', THROW_MARKER) === 0, 'the log holds the error message');
}

// Section 4.2: a slot whose name is registered already is logged and left to its owner, and
// the other slots work.
async function hotkeySlotTaken() {
    const name = slotKey(4);
    const line = `${name} is already registered`;
    const before = kompasLogLines(line);
    let held = false;
    forgetLaunch();
    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
    try {
        await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
        held = Main.wm.addKeybinding(name, kompas().stateObj.getSettings(), Meta.KeyBindingFlags.NONE, Shell.ActionMode.NORMAL, () => {}) !== Meta.KeyBindingAction.NONE;
        assert(held, `the test could not register ${name}`);
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitFor('Kompas to become active', () => kompas().state === ExtensionState.ACTIVE);
        await waitFor(`a log line that names ${name}`, () => kompasLogLines(line) === before + 1);
        await withHotkeys([launchHotkey()], async () => {
            await withKeyboard(async (keyboard) => pressHotkey(keyboard, J));
            await waitFor('the hotkey of another slot to launch the app', launched);
        });
        await whileDisabled(async () => {
            held = global.display.remove_keybinding(name);
            Main.wm.allowKeybinding(name, Shell.ActionMode.NONE);
            assert(held, `Kompas's disable() removed the ${name} binding it did not register`);
            held = false;
        });
    } finally {
        if (held) Main.wm.removeKeybinding(name);
        if (kompas().state !== ExtensionState.ACTIVE) Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitFor('Kompas to be active again', () => kompas().state === ExtensionState.ACTIVE);
        forgetLaunch();
    }
}

// Section 5.4: the log names a key that a hotkey and the toggle both hold.
async function hotkeyClashLog() {
    const line = `of ${slotKey(3)} is also bound by kompas-toggle`;
    const before = kompasLogLines(line);
    try {
        settings().set_strv(slotKey(3), settings().get_strv('kompas-toggle'));
        await waitFor('a log line for the clash', () => kompasLogLines(line) > before);
    } finally {
        clearSlots();
    }
}

// The request that opens the hotkey dialog for the result `id`.
function requestHotkey(id, name) {
    settings().set_value('prefs-request', new GLib.Variant('(sssx)', ['hotkey', id, name, Date.now()]));
}

function prefsFocused() {
    return prefsWindows().some((window) => global.display.focus_window === window);
}

// Sends `steps` until `done` holds, every 2 s, after the dialog of `id` was asked for. The shell
// cannot see when the window's process takes keys, and a lost capture makes Return close the
// dialog, so each try asks for the dialog again. GNOME asks once whether the window may take
// the shortcuts; Return allows it.
async function inDialog(keyboard, [id, name], steps, done) {
    let next = 0;
    let step = 0;
    await waitFor(
        `the dialog of ${name} to save`,
        () => {
            if (done()) return true;
            if (GLib.get_monotonic_time() < next) return false;
            next = GLib.get_monotonic_time() + 700_000;
            if (Main.modalActorFocusStack.length > 0) tapKey(keyboard, Clutter.KEY_Return);
            else if (!prefsFocused()) return false;
            else if (step === 0) requestHotkey(id, name);
            else steps[step - 1](keyboard);
            if (Main.modalActorFocusStack.length === 0) step = (step + 1) % (steps.length + 1);
            return false;
        },
        PREFS_LIMIT_MS * 2,
    );
}

const capture = (key) => (keyboard) => pressHotkey(keyboard, key);
const captureToggle = (keyboard) => {
    holdSuper(keyboard);
    tapKey(keyboard, Clutter.KEY_slash);
    releaseSuper(keyboard);
};
const pressReturn = (keyboard) => tapKey(keyboard, Clutter.KEY_Return);

// Runs `body` with a stand-in keyboard and an open preferences window.
async function withDialogs(body) {
    try {
        await withKeyboard(async (keyboard) => {
            await waitFor('a keyboard on the seat', hasSeatKeyboard);
            await withPrefsWindow(async (window) => {
                await waitFor('the preferences window to take the focus', prefsFocused, PREFS_LIMIT_MS);
                // Closed in every case, so a failed check reports its own reason.
                try {
                    await body(keyboard, window);
                } finally {
                    if (Main.modalActorFocusStack.length > 0) tapKey(keyboard, Clutter.KEY_Escape);
                    await closeAfterDialogs();
                }
            });
        });
    } finally {
        clearSlots();
    }
}

// A close that arrives while a dialog is open closes that dialog only.
async function closeAfterDialogs() {
    let next = 0;
    await waitFor(
        'the preferences window to close',
        () => {
            if (GLib.get_monotonic_time() > next) {
                next = GLib.get_monotonic_time() + 500_000;
                for (const window of prefsWindows()) window.delete(global.display.get_current_time_roundtrip());
            }
            return prefsWindows().length === 0;
        },
        PREFS_LIMIT_MS,
    );
}

function slotKeys(number) {
    return settings().get_strv(slotKey(number)).join();
}

const APP = [APP_ID, APP_NAME];

// Runs `label`, Set Alias or Set Hotkey before Show Preview, on the test app's row in the popup.
async function runSetAction(label) {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'kompas test app', APP_ID);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, APP_ID);
            tapKey(keyboard, Clutter.KEY_Tab);
            const labels = () => findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label').text);
            await waitFor('the action list', () => labels().length > 0);
            const at = labels().indexOf(label);
            assert(at !== -1 && at >= labels().length - 3 && at < labels().length - 1, `the action list shows [${labels().join(', ')}]`);
            for (let step = 0; step < at; step++) tapKey(keyboard, Clutter.KEY_Down);
            await waitFor(`${label} to be selected`, () => findActors('kompas-action-row')[at].has_style_pseudo_class('selected'));
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('the popup to close', () => !target.isOpen);
        });
    });
}

// Section 10.10: Set Hotkey opens the preferences, whose dialog captures the keys and saves the
// entry and its slot.
async function hotkeySetFromPopup() {
    await passDisplay(Gio.DBus.session);
    await withKeyboard(async (standIn) => {
        await waitFor('a keyboard on the seat', hasSeatKeyboard);
        try {
            await runSetAction(SET_HOTKEY);
            // GNOME asks over the window whether it may take the shortcuts, so the window need
            // not have the focus.
            await waitFor('the preferences window to map', () => prefsWindows().length > 0, PREFS_LIMIT_MS);
            await waitFor('the window to empty the request', () => settings().get_value('prefs-request').recursiveUnpack()[0] === '', PREFS_LIMIT_MS);
            await inDialog(standIn, APP, [capture(J), pressReturn], () => slotKeys(1) === J.keys);
            const entries = JSON.stringify(stored());
            assert(entries === JSON.stringify([[slotKey(1), APP_ID, APP_NAME]]), `the hotkeys are ${entries}`);
            await closeAfterDialogs();
            await waitForBinding(J);
        } finally {
            await closeAfterDialogs();
            clearSlots();
        }
    });
}

// Section 10.10: the dialog refuses the keys that open Kompas and the keys of another hotkey.
async function hotkeyTakenRefused() {
    setHotkeys([[slotKey(2), LAUNCH_ID, 'Kompas Launch App']]);
    settings().set_strv(slotKey(2), [K.keys]);
    const written = [];
    const watched = settings();
    const id = watched.connect(`changed::${slotKey(1)}`, () => written.push(watched.get_strv(slotKey(1)).join()));
    watched.get_strv(slotKey(1));
    try {
        await withDialogs(async (keyboard) => {
            // Each refused capture follows one that enables Save, so only a refusal keeps
            // Return from saving it.
            for (const refused of [captureToggle, capture(K)]) {
                settings().reset(slotKey(1));
                setHotkeys([[slotKey(2), LAUNCH_ID, 'Kompas Launch App']]);
                written.length = 0;
                const again = () => requestHotkey(...APP);
                await inDialog(keyboard, APP, [capture(J), refused, pressReturn, again, capture(J), pressReturn], () => slotKeys(1) === J.keys);
                const wrong = written.filter((keys) => keys !== '' && keys !== J.keys);
                assert(wrong.length === 0, `the dialog saved ${wrong.join(' and ')}`);
                assert(slotKeys(2) === K.keys, `the other hotkey has ${slotKeys(2)}`);
            }
        });
    } finally {
        watched.disconnect(id);
    }
}

// Section 10.10: the toggle's dialog refuses the keys of a hotkey, and saving keys that only a
// slot without an entry holds empties that slot.
async function toggleDialogRefuses() {
    setHotkeys([[slotKey(2), LAUNCH_ID, 'Kompas Launch App']]);
    settings().set_strv(slotKey(2), [K.keys]);
    settings().set_strv(slotKey(3), [J.keys]);
    const written = [];
    const watched = settings();
    const id = watched.connect('changed::kompas-toggle', () => written.push(watched.get_strv('kompas-toggle').join()));
    watched.get_strv('kompas-toggle');
    try {
        await withDialogs(async (keyboard, window) => {
            const frame = window.get_frame_rect();
            await withPointer(async (pointer) => {
                await settlePointerAt(pointer, window);
                let step = 0;
                let next = 0;
                // The shortcut row is the first of the page; a click opens its dialog.
                const steps = [
                    () => movePointer(pointer, Math.round(frame.x + frame.width / 2), frame.y + 137),
                    () => click(pointer),
                    () => pressHotkey(keyboard, K),
                    () => pressHotkey(keyboard, J),
                ];
                let moving = null;
                await waitFor(
                    'the toggle to take new keys',
                    () => {
                        // Without the refusal it takes the hotkey's keys, which fails below.
                        if ([J.keys, K.keys].includes(watched.get_strv('kompas-toggle').join())) return true;
                        if (GLib.get_monotonic_time() < next) return false;
                        next = GLib.get_monotonic_time() + 700_000;
                        if (Main.modalActorFocusStack.length > 0) tapKey(keyboard, Clutter.KEY_Return);
                        else moving = steps[step++ % steps.length]();
                        return false;
                    },
                    PREFS_LIMIT_MS,
                );
                await moving;
            });
            assert(written.join(' ') === J.keys, `the toggle was written as ${written.join(' then ')}`);
            assert(slotKeys(3) === '', `the slot without a hotkey keeps ${slotKeys(3)}`);
            assert(slotKeys(2) === K.keys, `the hotkey has ${slotKeys(2)}`);
        });
    } finally {
        watched.disconnect(id);
        watched.reset('kompas-toggle');
    }
}

function inventedHotkeys(count) {
    return Array.from({ length: count }, (_, index) => [slotKey(index + 1), `invented-${index}.desktop`, `Invented ${index}`]);
}

// Section 10.10: with all ten slots in use the dialog saves nothing, and a freed slot takes the
// hotkey again.
async function hotkeyAllInUse() {
    setHotkeys(inventedHotkeys(SLOT_COUNT));
    await withDialogs(async (keyboard) => {
        let tries = 0;
        const counted = (keys) => {
            pressReturn(keys);
            tries += 1;
        };
        await inDialog(keyboard, APP, [capture(J), counted], () => tries >= 2);
        const full = JSON.stringify(stored());
        assert(full === JSON.stringify(inventedHotkeys(SLOT_COUNT)), `the hotkeys are ${full}`);
        setHotkeys(inventedHotkeys(SLOT_COUNT - 1));
        await inDialog(keyboard, APP, [capture(J), pressReturn], () => slotKeys(SLOT_COUNT) === J.keys);
        assert(stored().at(-1).join() === [slotKey(SLOT_COUNT), APP_ID, APP_NAME].join(), `the hotkeys are ${stored()}`);
    });
}

// Moves a new pointer onto the window. Its first motion can open the overview, which the hot
// corner does, so the overview hides again and the window takes the focus back.
async function settlePointerAt(pointer, window) {
    const frame = window.get_frame_rect();
    await movePointer(pointer, Math.round(frame.x + frame.width / 2), Math.round(frame.y + frame.height / 2));
    await waitOut(SEEN_WAITING_MS);
    Main.overview.hide();
    await waitFor('the overview to hide', () => !Main.overview.visible);
    window.activate(global.get_current_time());
    await waitFor('the preferences window to take the focus', prefsFocused);
}

// Clicks Undo in the toast until the hotkey is back. The toast slides in at the foot of the
// window, with Undo right of its middle. A press right after the motion can reach the window
// before the pointer does, so the two are apart.
async function clickUndo(window) {
    const frame = window.get_frame_rect();
    await withPointer(async (pointer) => {
        await settlePointerAt(pointer, window);
        for (let tries = 0; tries < 8 && stored().length === 0; tries++) {
            await movePointer(pointer, Math.round(frame.x + frame.width * 0.7), frame.y + frame.height - 48);
            await waitOut(SEEN_WAITING_MS);
            click(pointer);
            await waitOut(SEEN_WAITING_MS);
        }
    });
}

// Section 10.10: Remove Hotkey empties the slot and the entry, and Undo restores both.
async function hotkeyRemoveAndUndo() {
    const entry = [slotKey(1), ...APP];
    setHotkeys([entry]);
    settings().set_strv(slotKey(1), [J.keys]);
    const order = [];
    const watched = settings();
    const ids = ['hotkeys', slotKey(1)].map((key) => watched.connect(`changed::${key}`, () => order.push(key)));
    watched.get_value('hotkeys');
    watched.get_strv(slotKey(1));
    try {
        await withDialogs(async (keyboard, window) => {
            // The last widget of the dialog is Remove Hotkey, which Shift+Tab reaches first.
            const backTab = (keys) => {
                sendKey(keys, Clutter.KEY_Shift_L, Clutter.KeyState.PRESSED);
                tapKey(keys, Clutter.KEY_Tab);
                sendKey(keys, Clutter.KEY_Shift_L, Clutter.KeyState.RELEASED);
            };
            const confirm = (keys) => {
                // Only the writes of the press that removes count.
                order.length = 0;
                pressReturn(keys);
            };
            await inDialog(keyboard, APP, [backTab, confirm], () => stored().length === 0);
            assert(slotKeys(1) === '', `the slot keeps ${slotKeys(1)}`);
            await waitFor('both writes', () => order.includes('hotkeys') && order.includes(slotKey(1)));
            assert(order.indexOf(slotKey(1)) < order.indexOf('hotkeys'), `the writes came as ${order.join(', ')}`);
            await waitForBinding(J, false);
            await clickUndo(window);
            await waitFor('Undo to restore the hotkey', () => stored().length === 1);
            assert(JSON.stringify(stored()) === JSON.stringify([entry]), `the hotkeys are ${JSON.stringify(stored())}`);
            await waitFor('the slot to get its keys back', () => slotKeys(1) === J.keys);
            await waitForBinding(J);
        });
    } finally {
        for (const id of ids) watched.disconnect(id);
    }
}

// Section 10.10: the preferences window loads with broken and gone hotkeys, and logs no value.
async function hotkeyPreferences() {
    setHotkeys([
        [slotKey(1), 'kompas-gone.desktop', 'Invented & <plain>'],
        ['', '', ''],
        ['kompas-zzsecret', APP_ID, 'Zzsecret broken'],
    ]);
    settings().set_strv(slotKey(1), ['not an accelerator']);
    try {
        await withPrefsWindow(() => {
            assert(logLines('zzsecret') + logLines('Zzsecret') === 0, 'a log line holds a value');
        });
    } finally {
        clearSlots();
    }
}

// Section 10.10: the action brings an open preferences window that is behind another window to
// the front. Set Alias is used, whose dialog takes no shortcuts, so GNOME asks nothing.
async function prefsComesForward() {
    const { alpha } = await requireTestWindows();
    await withPrefsWindow(async (window) => {
        await waitFor('the preferences window to take the focus', prefsFocused, PREFS_LIMIT_MS);
        await focusWindow(alpha);
        await idle();
        await runSetAction(SET_ALIAS);
        await waitFor('the preferences window to come to the front', () => global.display.focus_window === window);
        const stack = global.display.sort_windows_by_stacking([window, alpha]);
        assert(stack.at(-1) === window, 'the preferences window is behind the other window');
        await waitFor('the window to empty the request', () => settings().get_value('prefs-request').recursiveUnpack()[0] === '', PREFS_LIMIT_MS);
        assert(prefsWindows().length === 1, `${prefsWindows().length} preferences windows`);
        await closeAfterDialogs();
    });
}

export const hotkeyChecks = [
    ['hotkey-runs-app', hotkeyRunsApp],
    ['hotkey-popup-open', hotkeyPopupOpen],
    ['hotkey-not-recorded', hotkeyNotRecorded],
    ['hotkey-gone', hotkeyGone],
    ['hotkey-invalid-skipped', hotkeyInvalidSkipped],
    ['hotkey-commands', hotkeyCommands],
    ['hotkey-radios', hotkeyRadios],
    ['hotkey-power', hotkeyPower],
    ['hotkey-paste-waits', hotkeyPasteWaits],
    ['hotkey-paste-overview', hotkeyPasteFromOverview],
    ['hotkey-paste-limit', hotkeyPasteLimit],
    ['hotkey-paste-cancelled', hotkeyPasteCancelled],
    ['hotkey-paste-second', hotkeyPasteSecond],
    ['hotkey-paste-wrong-mode', hotkeyPasteWrongMode],
    ['hotkey-changes-apply', hotkeyChangesApply],
    ['hotkey-disable-releases', hotkeyDisableReleases],
    ['hotkey-clash-log', hotkeyClashLog],
    ['hotkey-action-throws', hotkeyActionThrows],
    ['hotkey-slot-taken', hotkeySlotTaken],
    ['hotkey-set-from-popup', hotkeySetFromPopup],
    ['hotkey-taken-refused', hotkeyTakenRefused],
    ['toggle-dialog-refuses-hotkey', toggleDialogRefuses],
    ['hotkey-all-in-use', hotkeyAllInUse],
    ['hotkey-remove-undo', hotkeyRemoveAndUndo],
    ['hotkey-preferences', hotkeyPreferences],
    ['prefs-comes-forward', prefsComesForward],
];
