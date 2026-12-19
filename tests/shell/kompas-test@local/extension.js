// Test driver for the headless shell harness (docs/architecture.md section 13.2).
// Plain JavaScript on purpose: it is never shipped and runs without a build step.
// It logs one line per check, `KOMPAS-TEST PASS <name>` or
// `KOMPAS-TEST FAIL <name>: <reason>`, then `KOMPAS-TEST DONE`.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { settingsChecks } from './settings-checks.js';

const KOMPAS_UUID = 'kompas@sophiedkk.github.io';
const TOGGLE_KEY = 'kompas-toggle';
const APP_ID = 'kompas-test-app.desktop';
const LAUNCH_ID = 'kompas-launch-app.desktop';
const HIDDEN_ID = 'kompas-hidden-app.desktop';
// tests/shell/kompas-test-window.js opens these two windows for this app.
const WINDOW_APP_ID = 'local.kompas.TestWindow.desktop';
const ALPHA_TITLE = 'Kompas Window Alpha';
const BETA_TITLE = 'Kompas Window Beta';
// The client starts gjs and Gtk, which takes longer than a shell-side change.
const CLIENT_LIMIT_MS = 30000;
// The harness writes the launch app's Exec line to create this file.
const LAUNCH_MARKER = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-launched']);
const WAIT_LIMIT_MS = 5000;
// scripts/test-shell.fish --screenshots sets this to an absolute folder.
const SCREENSHOT_DIR = GLib.getenv('KOMPAS_TEST_SCREENSHOTS');
const SCREENSHOT_MARGIN = 24;
const POLL_MS = 20;
const TOGGLE_COUNT = 20;

function say(line) {
    console.log(`KOMPAS-TEST ${line}`);
}

function describe(error) {
    return error instanceof Error ? error.message : String(error);
}

function kompas() {
    return Main.extensionManager.lookup(KOMPAS_UUID);
}

function popup() {
    return kompas()?.stateObj?.popup;
}

function assert(condition, reason) {
    if (!condition) throw new Error(reason);
}

function idle() {
    return new Promise((resolve) => {
        GLib.idle_add(GLib.PRIORITY_LOW, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

// Polls a condition until it holds or the time limit passes; never a fixed sleep.
function waitFor(description, condition, limitMs = WAIT_LIMIT_MS) {
    return new Promise((resolve, reject) => {
        const deadline = GLib.get_monotonic_time() + limitMs * 1000;
        const poll = () => {
            let met = false;
            try {
                met = condition();
            } catch (error) {
                reject(error);
                return GLib.SOURCE_REMOVE;
            }
            if (met) {
                resolve();
                return GLib.SOURCE_REMOVE;
            }
            if (GLib.get_monotonic_time() > deadline) {
                reject(new Error(`timed out after ${limitMs} ms waiting for ${description}`));
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        };
        if (poll() === GLib.SOURCE_CONTINUE) GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, poll);
    });
}

function requirePopup() {
    const current = popup();
    assert(current, `Kompas popup is ${current}, expected an object`);
    return current;
}

function kompasActors() {
    const found = [];
    const visit = (actor) => {
        // Kompas names its actors `kompas-*` and its classes `Kompas*`. A looser match would
        // also hit the overview tile labelled "Kompas Test App".
        const labels = [actor.name, actor.style_class, actor.constructor.name];
        if (labels.some((label) => /^(kompas[-_.]|Kompas[A-Z])/.test(label ?? ''))) found.push(labels.join(' ').trim());
        for (const child of actor.get_children()) visit(child);
    };
    visit(global.stage);
    return found;
}

async function rapidToggles() {
    const target = requirePopup();
    await waitFor('the popup to start closed', () => !target.isOpen);
    for (let i = 0; i < TOGGLE_COUNT; i++) {
        target.toggle();
        const expected = i % 2 === 0;
        assert(target.isOpen === expected, `isOpen is ${target.isOpen} after toggle ${i + 1}, expected ${expected}`);
    }
    await idle();
    assert(!target.isOpen, 'popup is open after an even number of toggles');
}

async function showHideSameTick() {
    const target = requirePopup();
    target.open();
    target.close();
    assert(!target.isOpen, 'popup is open right after open() then close()');
    await idle();
    assert(!target.isOpen, 'popup is open after an idle following open() then close()');
    target.open();
    await waitFor('the popup to open again', () => target.isOpen);
    target.close();
    await waitFor('the popup to close', () => !target.isOpen);
}

async function closeOnFocusLoss() {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    global.stage.set_key_focus(null);
    await waitFor('the popup to close after focus loss', () => !target.isOpen);
}

async function disableWhileOpen() {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    let destroyed = false;
    findActor('kompas-popup').connect('destroy', () => {
        destroyed = true;
    });
    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
    try {
        await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
        assert(popup() === null, `popup is ${popup()} after disable, expected null`);
        const modals = Main.modalActorFocusStack.length;
        assert(modals === 0, `${modals} modal grabs left after disable`);
        assert(Main.actionMode === Shell.ActionMode.NORMAL, `action mode is ${Main.actionMode} after disable`);
        assert(destroyed, 'the popup root did not emit destroy');
        const left = kompasActors();
        assert(left.length === 0, `actors left on the stage after disable: ${left.join(', ')}`);
        assert(!hasShortcut(), `${TOGGLE_KEY} is still allowed after disable`);
        // Mutter refuses a name it still holds, so a successful add proves the removal.
        const probe = Main.wm.addKeybinding(
            TOGGLE_KEY,
            kompas().stateObj.getSettings(),
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NONE,
            () => {},
        );
        if (probe !== Meta.KeyBindingAction.NONE) Main.wm.removeKeybinding(TOGGLE_KEY);
        assert(probe !== Meta.KeyBindingAction.NONE, `Mutter still holds ${TOGGLE_KEY} after disable`);
    } finally {
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitFor('Kompas to become active again', () => kompas().state === ExtensionState.ACTIVE);
    }
    assert(popup(), 'popup missing after re-enable');
}

const MEDIA_KEYS = 'org.gnome.settings-daemon.plugins.media-keys';
const CUSTOM_PATH = `/${MEDIA_KEYS.replaceAll('.', '/')}/custom-keybindings/kompas-test/`;

// Sets an invented custom shortcut on Kompas's key in the throwaway settings.
async function gnomeShortcutClash() {
    const mediaKeys = new Gio.Settings({ schema_id: MEDIA_KEYS });
    const custom = new Gio.Settings({ schema_id: `${MEDIA_KEYS}.custom-keybinding`, path: CUSTOM_PATH });
    const list = mediaKeys.get_strv('custom-keybindings');
    const source = 'custom shortcut kompas-test';
    const before = kompasLogLines(source);
    try {
        custom.set_string('name', 'Invented test shortcut');
        custom.set_string('command', 'true');
        custom.set_string('binding', '<Mod4>slash');
        mediaKeys.set_strv('custom-keybindings', [...list, CUSTOM_PATH]);
        await waitFor(`a Kompas log line that names the ${source}`, () => kompasLogLines(source) > before);
        assert(kompasLogLines('Invented test shortcut') === 0, 'the log line carries the custom shortcut name');
    } finally {
        mediaKeys.set_strv('custom-keybindings', list);
        for (const key of ['name', 'command', 'binding']) custom.reset(key);
    }
}

// An invented app's portal shortcuts, written where gnome-control-center stores the ones the
// user approved (docs/architecture.md section 9.2), in the throwaway settings.
const PORTAL_SCHEMA = 'org.gnome.settings-daemon.global-shortcuts';
const PORTAL_APP = 'local.kompas.PortalApp';
const PORTAL_PATH = `/org/gnome/settings-daemon/global-shortcuts/${PORTAL_APP}/`;
const PORTAL_DESCRIPTION = 'Invented portal description';

function portalShortcuts(entries) {
    return new GLib.Variant(
        'a(sa{sv})',
        entries.map(([id, accelerator]) => [
            id,
            { description: new GLib.Variant('s', PORTAL_DESCRIPTION), shortcuts: new GLib.Variant('as', [accelerator]) },
        ]),
    );
}

async function portalShortcutClash() {
    const list = new Gio.Settings({ schema_id: PORTAL_SCHEMA });
    const app = new Gio.Settings({ schema_id: `${PORTAL_SCHEMA}.application`, path: PORTAL_PATH });
    const apps = list.get_strv('applications');
    const first = `app ${PORTAL_APP} shortcut kompas-first`;
    const second = `app ${PORTAL_APP} shortcut kompas-second`;
    const firstBefore = kompasLogLines(first);
    const secondBefore = kompasLogLines(second);
    try {
        app.set_value('shortcuts', portalShortcuts([['kompas-first', '<Super>slash']]));
        list.set_strv('applications', [...apps, PORTAL_APP]);
        await waitFor(`a Kompas log line that names ${first}`, () => kompasLogLines(first) > firstBefore);
        // A second shortcut on the keystroke proves the check ran again on changed::shortcuts.
        app.set_value(
            'shortcuts',
            portalShortcuts([
                ['kompas-first', '<Super>slash'],
                ['kompas-second', '<Mod4>slash'],
            ]),
        );
        await waitFor(`a Kompas log line that names ${second}`, () => kompasLogLines(second) > secondBefore);
        const firstLines = kompasLogLines(first) - firstBefore;
        assert(firstLines === 1, `Kompas logged ${first} ${firstLines} times, expected once`);
        assert(kompasLogLines(PORTAL_DESCRIPTION) === 0, 'the log line carries the shortcut description');
    } finally {
        list.set_strv('applications', apps);
        app.reset('shortcuts');
    }
}

// scripts/test-shell.fish installs both fixtures disabled. kompas-clash@local holds Kompas's
// keystroke in an `as` and an `s` key; kompas-unreadable@local has an uncompiled schema.
const CLASH_UUID = 'kompas-clash@local';
const UNREADABLE_UUID = 'kompas-unreadable@local';

async function setFixtureState(uuid, enabled) {
    const manager = Main.extensionManager;
    assert(enabled ? manager.enableExtension(uuid) : manager.disableExtension(uuid), `the shell refused ${uuid}`);
    const state = enabled ? ExtensionState.ACTIVE : ExtensionState.INACTIVE;
    await waitFor(`${uuid} to reach state ${state}`, () => manager.lookup(uuid)?.state === state);
}

async function extensionShortcutClash() {
    const clashBefore = kompasLogLines(CLASH_UUID);
    const unreadableBefore = kompasLogLines(UNREADABLE_UUID);
    try {
        await setFixtureState(UNREADABLE_UUID, true);
        await setFixtureState(CLASH_UUID, true);
        await waitFor(`a Kompas log line that names ${CLASH_UUID}`, () => kompasLogLines(CLASH_UUID) > clashBefore);
        await waitFor(`a Kompas log line that names ${UNREADABLE_UUID}`, () => kompasLogLines(UNREADABLE_UUID) > unreadableBefore);
        // Each state change scans again; the uuids stay logged once.
        await setFixtureState(CLASH_UUID, false);
        await setFixtureState(CLASH_UUID, true);
        await idle();
        const clashLines = kompasLogLines(CLASH_UUID) - clashBefore;
        assert(clashLines === 1, `Kompas logged ${CLASH_UUID} ${clashLines} times, expected once`);
        const unreadableLines = kompasLogLines(UNREADABLE_UUID) - unreadableBefore;
        assert(unreadableLines === 1, `Kompas logged ${UNREADABLE_UUID} ${unreadableLines} times, expected once`);
        assert(kompasLogLines(`extension ${KOMPAS_UUID}`) === 0, 'Kompas logged a clash with its own setting');
        assert(kompasLogLines('Invented label') === 0, 'the log line carries a setting value');
    } finally {
        for (const uuid of [CLASH_UUID, UNREADABLE_UUID]) {
            if (Main.extensionManager.lookup(uuid)?.state === ExtensionState.ACTIVE) await setFixtureState(uuid, false);
        }
    }
}

// Calls enable() directly so the expected throw stays out of the shell's error log.
async function enableFailure() {
    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
    await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
    const stateObj = kompas().stateObj;
    stateObj.getSettings = () => {
        throw new Error('kompas-test: getSettings refused');
    };
    try {
        let thrown = null;
        try {
            stateObj.enable();
        } catch (error) {
            thrown = error;
        }
        assert(thrown?.message === 'kompas-test: getSettings refused', `enable() threw ${describe(thrown)}`);
        assert(popup() === null, `popup is ${popup()} after a failed enable, expected null`);
        const left = kompasActors();
        assert(left.length === 0, `actors left on the stage after a failed enable: ${left.join(', ')}`);
    } finally {
        delete stateObj.getSettings;
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitFor('Kompas to become active again', () => kompas().state === ExtensionState.ACTIVE);
    }
    assert(popup(), 'popup missing after re-enable');
}

async function appSearch() {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        target.setQuery('Kompas Test');
        await waitFor(`${APP_ID} first in the results`, () => target.resultIds[0] === APP_ID);
    } catch (error) {
        throw new Error(`${describe(error)}; results: [${[...target.resultIds].join(', ')}]`);
    } finally {
        target.close();
    }
}

// Returns the stage's actors with this name, depth first in child order.
function findActors(name) {
    const found = [];
    const visit = (actor) => {
        if (actor.name === name) found.push(actor);
        for (const child of actor.get_children()) visit(child);
    };
    visit(global.stage);
    return found;
}

function findActor(name) {
    const [actor] = findActors(name);
    assert(actor, `no ${name} actor on the stage`);
    return actor;
}

function firstRow() {
    return findActors('kompas-row')[0];
}

function selectedRow() {
    return findActors('kompas-row').findIndex((row) => row.has_style_pseudo_class('selected'));
}

function modifiers() {
    return global.get_pointer()[2];
}

// NOTE: meta_virtual_input_device_native_dispose (meta-virtual-input-device-native.c, Mutter
// 51.2) clears impl_state at once, so an event still queued on the input thread dereferences
// NULL (SIGSEGV in notify_keyval_in_impl or notify_button_in_impl). Settle before disposing.

// Each settle step sends one last event and waits for its effect, so every earlier one is done.
// The modifier state is seat-wide and polled, so a modifier the body pressed could show its own
// press or release instead: the keyboard settles with a modifier it never sent.
const SETTLE_MODIFIERS = [
    [Clutter.KEY_Shift_L, Clutter.ModifierType.SHIFT_MASK, 'Shift'],
    [Clutter.KEY_Alt_L, Clutter.ModifierType.MOD1_MASK, 'Alt'],
];

async function settleKeyboard(keyboard) {
    const sent = sentKeyvals.get(keyboard) ?? new Set();
    const settle = SETTLE_MODIFIERS.find(([keyval]) => !sent.has(keyval));
    assert(settle, 'the keyboard sent every settle modifier, so none can show that its events are done');
    const [keyval, mask, name] = settle;
    sendKey(keyboard, keyval, Clutter.KeyState.PRESSED);
    await waitFor(`${name} to be down`, () => modifiers() & mask);
    sendKey(keyboard, keyval, Clutter.KeyState.RELEASED);
    await waitFor(`${name} to be up`, () => !(modifiers() & mask));
}

async function settlePointer(pointer) {
    if (modifiers() & Clutter.ModifierType.BUTTON1_MASK) sendButton(pointer, Clutter.ButtonState.RELEASED);
    const [x, y] = global.get_pointer();
    await movePointer(pointer, x > 0 ? x - 1 : x + 1, y);
    await waitFor('the button to be up', () => !(modifiers() & Clutter.ModifierType.BUTTON1_MASK));
}

// NOTE: js/ui/keyboard.js (tag 51.2) drives the on-screen keyboard the same way: a virtual
// device from the default seat, notify_keyval with microsecond times, run_dispose to release.
async function withDevice(type, body) {
    const seat = global.stage.context.get_backend().get_default_seat();
    const device = seat.create_virtual_device(type);
    try {
        return await body(device);
    } finally {
        try {
            if (type === Clutter.InputDeviceType.KEYBOARD_DEVICE) await settleKeyboard(device);
            else await settlePointer(device);
        } finally {
            device.run_dispose();
        }
    }
}

// The keyvals each virtual keyboard sent, for settleKeyboard.
const sentKeyvals = new WeakMap();

function sendKey(keyboard, keyval, state) {
    if (!sentKeyvals.has(keyboard)) sentKeyvals.set(keyboard, new Set());
    sentKeyvals.get(keyboard).add(keyval);
    keyboard.notify_keyval(GLib.get_monotonic_time(), keyval, state);
}

function tapKey(keyboard, keyval) {
    sendKey(keyboard, keyval, Clutter.KeyState.PRESSED);
    sendKey(keyboard, keyval, Clutter.KeyState.RELEASED);
}

// Super+slash is the schema default of kompas-toggle.
function pressShortcut(keyboard) {
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, Clutter.KEY_slash);
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
}

// The first absolute motion of a new virtual pointer lands at y 0, so the motion is sent twice.
async function movePointer(pointer, x, y) {
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    await waitFor(`the pointer to reach ${x},${y}`, () => {
        const [px, py] = global.get_pointer();
        return px === x && py === y;
    });
}

function sendButton(pointer, state, button = Clutter.BUTTON_PRIMARY) {
    pointer.notify_button(GLib.get_monotonic_time(), button, state);
}

function contains(rect, x, y) {
    return x >= rect.get_x() && x < rect.get_x() + rect.get_width() && y >= rect.get_y() && y < rect.get_y() + rect.get_height();
}

function hasShortcut() {
    return (Main.wm._allowedKeybindings[TOGGLE_KEY] ?? 0) !== Shell.ActionMode.NONE;
}

async function waitForState(description, state) {
    await waitFor(`Kompas to become ${description}`, () => kompas().state === state);
}

async function keyboardNavigation() {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            target.setQuery('Kompas');
            await waitFor('two results', () => target.resultIds.includes(APP_ID) && target.resultIds.includes(LAUNCH_ID));
            assert(selectedRow() === 0, `row ${selectedRow()} is selected after a search, expected 0`);
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select row 1', () => selectedRow() === 1);
            tapKey(keyboard, Clutter.KEY_Up);
            await waitFor('Up to select row 0', () => selectedRow() === 0);
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('Escape to close the popup', () => !target.isOpen);
        });
    } finally {
        target.close();
    }
}

async function enterActivates() {
    const marker = Gio.File.new_for_path(LAUNCH_MARKER);
    if (marker.query_exists(null)) marker.delete(null);
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            target.setQuery('Kompas Launch');
            await waitFor(`${LAUNCH_ID} first in the results`, () => target.resultIds[0] === LAUNCH_ID);
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('Enter to close the popup', () => !target.isOpen);
            await waitFor('the launched app to create its marker file', () => marker.query_exists(null));
        });
    } finally {
        target.close();
    }
}

// NOTE: js/ui/windowManager.js (tag 51.2): _filterKeybinding blocks a binding whose allowed
// modes miss Main.actionMode, so a real key press shows the POPUP mode works.
async function shortcutToggles() {
    const target = requirePopup();
    const modes = Main.wm._allowedKeybindings[TOGGLE_KEY] ?? 0;
    assert(modes & Shell.ActionMode.POPUP, `${TOGGLE_KEY} is allowed in modes ${modes}, without POPUP`);
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        assert(Main.actionMode === Shell.ActionMode.POPUP, `action mode is ${Main.actionMode} while open`);
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            pressShortcut(keyboard);
            await waitFor('the shortcut to close the popup', () => !target.isOpen);
            pressShortcut(keyboard);
            await waitFor('the shortcut to open the popup again', () => target.isOpen);
        });
    } finally {
        target.close();
    }
}

// The press inside lands below the entry, where the recent picks would put a row.
async function clickOutside() {
    await withEmptyState('nothing', clickOutsideBox);
}

async function clickOutsideBox() {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    const root = findActor('kompas-popup');
    let presses = 0;
    const id = root.connect('captured-event', (_actor, event) => {
        if (event.type() === Clutter.EventType.BUTTON_PRESS) presses++;
        return Clutter.EVENT_PROPAGATE;
    });
    try {
        await withDevice(Clutter.InputDeviceType.POINTER_DEVICE, async (pointer) => {
            const boxActor = findActor('kompas-box');
            const entryActor = findActor('kompas-entry');
            await waitFor('the box to be allocated', () => boxActor.has_allocation() && entryActor.has_allocation());
            const box = boxActor.get_transformed_extents();
            const entry = entryActor.get_transformed_extents();
            // The box padding below the entry, so the press reaches the root's own handler.
            const insideX = Math.floor(entry.get_x() + entry.get_width() / 2);
            const insideY = Math.floor((entry.get_y() + entry.get_height() + box.get_y() + box.get_height()) / 2);
            assert(contains(box, insideX, insideY) && !contains(entry, insideX, insideY), 'no box padding below the entry');
            await movePointer(pointer, insideX, insideY);
            sendButton(pointer, Clutter.ButtonState.PRESSED);
            sendButton(pointer, Clutter.ButtonState.RELEASED);
            await waitFor('the press inside to arrive', () => presses === 1);
            await waitFor('the button to be up', () => !(modifiers() & Clutter.ModifierType.BUTTON1_MASK));
            await idle();
            assert(target.isOpen, 'a press inside the box closed the popup');

            const outsideY = Math.floor(box.get_y() + box.get_height() + 40);
            assert(outsideY < Main.layoutManager.primaryMonitor.height, 'no room below the box');
            await movePointer(pointer, insideX, outsideY);
            sendButton(pointer, Clutter.ButtonState.PRESSED);
            await waitFor('a press outside the box to close the popup', () => !target.isOpen);
            sendButton(pointer, Clutter.ButtonState.RELEASED);
        });
    } finally {
        root.disconnect(id);
        target.close();
    }
}

function fixedPosition(actor) {
    const [, x, y] = actor.get_fixed_position();
    return `${x},${y}`;
}

// Moves the root off its place, so only the popup's own handler can put it back.
async function monitorsChanged() {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    const root = findActor('kompas-popup');
    const box = findActor('kompas-box');
    const monitor = Main.layoutManager.primaryMonitor;
    try {
        root.set_position(17, 23);
        Main.layoutManager.emit('monitors-changed');
        assert(target.isOpen, 'monitors-changed closed the popup while a primary monitor exists');
        assert(fixedPosition(root) === `${monitor.x},${monitor.y}`, `root at ${fixedPosition(root)} after monitors-changed`);
        const [width, height] = root.get_size();
        assert(width === monitor.width && height === monitor.height, `root is ${width}x${height} after monitors-changed`);
        assert(fixedPosition(box) === `0,${Math.floor(monitor.height / 6)}`, `box at ${fixedPosition(box)}`);
        await idle();
        assert(target.isOpen, 'popup closed after monitors-changed');
        assert(root.contains(global.stage.key_focus), 'key focus left the popup after monitors-changed');
    } finally {
        target.close();
    }
    root.set_position(17, 23);
    Main.layoutManager.emit('monitors-changed');
    assert(!target.isOpen, 'monitors-changed opened the closed popup');
    assert(fixedPosition(root) === '17,23', 'the closed popup still handles monitors-changed');
}

// GJS freezes `console`, so the shell's own log is the only place to see a warning.
function kompasLogLines(word) {
    const path = GLib.getenv('KOMPAS_TEST_LOG');
    assert(path, 'KOMPAS_TEST_LOG is not set');
    const [, bytes] = GLib.file_get_contents(path);
    return new TextDecoder()
        .decode(bytes)
        .split('\n')
        .filter((line) => line.includes('[Kompas]') && line.includes(word)).length;
}

// NOTE: js/ui/windowManager.js (tag 51.2): a failed addKeybinding leaves _allowedKeybindings
// as it was, and removeKeybinding trusts remove_keybinding's boolean to say a name was held.
async function shortcutTaken() {
    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
    await waitForState('inactive', ExtensionState.INACTIVE);
    const warningsBefore = kompasLogLines(TOGGLE_KEY);
    const settings = kompas().stateObj.getSettings();
    let held =
        Main.wm.addKeybinding(TOGGLE_KEY, settings, Meta.KeyBindingFlags.NONE, Shell.ActionMode.NORMAL, () => {}) !==
        Meta.KeyBindingAction.NONE;
    try {
        assert(held, `the test could not register ${TOGGLE_KEY}`);
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitForState('active', ExtensionState.ACTIVE);
        assert(popup(), 'Kompas has no popup without its shortcut');
        await waitFor(`a Kompas log line that names ${TOGGLE_KEY}`, () => kompasLogLines(TOGGLE_KEY) > warningsBefore);
        const modes = Main.wm._allowedKeybindings[TOGGLE_KEY];
        assert(modes === Shell.ActionMode.NORMAL, `Kompas changed the test binding's modes to ${modes}`);
        assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
        await waitForState('inactive', ExtensionState.INACTIVE);
        held = global.display.remove_keybinding(TOGGLE_KEY);
        Main.wm.allowKeybinding(TOGGLE_KEY, Shell.ActionMode.NONE);
        assert(held, `Kompas's disable() removed the ${TOGGLE_KEY} binding it did not register`);
        held = false;
    } finally {
        if (kompas().state === ExtensionState.ACTIVE) {
            Main.extensionManager.disableExtension(KOMPAS_UUID);
            await waitForState('inactive', ExtensionState.INACTIVE);
        }
        if (held) Main.wm.removeKeybinding(TOGGLE_KEY);
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitForState('active again', ExtensionState.ACTIVE);
    }
    assert(hasShortcut(), `Kompas has no ${TOGGLE_KEY} binding after the test released it`);
}

async function launchApp() {
    const target = requirePopup();
    assert(!GLib.file_test(LAUNCH_MARKER, GLib.FileTest.EXISTS), 'the launch marker exists before the launch');
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    target.setQuery('Kompas Launch');
    await waitFor(`${LAUNCH_ID} first in the results`, () => target.resultIds[0] === LAUNCH_ID);
    const row = firstRow();
    assert(row, 'no kompas-row actor for the first result');
    row.emit('clicked', 1);
    assert(!target.isOpen, 'popup is still open after activating a result');
    await waitFor('the launched app to create its marker file', () =>
        GLib.file_test(LAUNCH_MARKER, GLib.FileTest.EXISTS),
    );
    // enter-activates launches the same app, so each check starts without the marker.
    Gio.File.new_for_path(LAUNCH_MARKER).delete(null);
}

async function hiddenApp() {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        target.setQuery('Kompas');
        await waitFor(`${APP_ID} in the results`, () => target.resultIds.includes(APP_ID));
        assert(!target.resultIds.includes(HIDDEN_ID), `${HIDDEN_ID} (NoDisplay=true) is in the results`);
    } finally {
        target.close();
    }
}

function windowResultId(window) {
    return `window:${window.get_id()}`;
}

function testWindow(title) {
    return global.display.list_all_windows().find((window) => window.get_title() === title) ?? null;
}

function windowApp(window) {
    return Shell.WindowTracker.get_default().get_window_app(window)?.get_id() ?? null;
}

// Launches the client once and returns its two windows, each tracked as the window app's.
async function requireTestWindows() {
    const launch = testWindow(ALPHA_TITLE) === null && testWindow(BETA_TITLE) === null;
    if (launch) {
        const app = Shell.AppSystem.get_default().lookup_app(WINDOW_APP_ID);
        assert(app, `${WINDOW_APP_ID} is not installed`);
        app.activate();
    }
    const ready = (title) => {
        const window = testWindow(title);
        return window !== null && windowApp(window) === WINDOW_APP_ID;
    };
    await waitFor('both test windows to open', () => ready(ALPHA_TITLE) && ready(BETA_TITLE), CLIENT_LIMIT_MS);
    const windows = { alpha: testWindow(ALPHA_TITLE), beta: testWindow(BETA_TITLE) };
    // Mutter focuses a new window once it is shown. A popup grab defers that focus to after the
    // grab, where it would undo a check's own focus, so the first popup waits for it.
    if (launch) {
        await waitFor('a test window to take the focus', () =>
            [windows.alpha, windows.beta].includes(global.display.focus_window),
        );
    }
    return windows;
}

async function focusWindow(window) {
    window.activate(global.get_current_time());
    await waitFor(`${windowResultId(window)} to have focus`, () => global.display.focus_window === window);
    await idle();
    assert(global.display.focus_window === window, `${windowResultId(window)} lost the focus right after it took it`);
}

async function searchFor(target, query, expectedId) {
    target.setQuery(query);
    try {
        await waitFor(`${expectedId} in the results`, () => target.resultIds.includes(expectedId));
    } catch (error) {
        throw new Error(`${describe(error)}; results: [${[...target.resultIds].join(', ')}]`);
    }
}

async function windowSearch() {
    const { beta } = await requireTestWindows();
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await searchFor(target, 'window bet', windowResultId(beta));
    } finally {
        target.close();
    }
}

async function windowByAppName() {
    const { alpha, beta } = await requireTestWindows();
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        // The app is "Kompas Window App"; neither window title contains "window app".
        await searchFor(target, 'window app', windowResultId(alpha));
        await searchFor(target, 'window app', windowResultId(beta));
    } finally {
        target.close();
    }
}

function rowFor(target, id) {
    const index = target.resultIds.indexOf(id);
    const row = findActors('kompas-row')[index];
    assert(row, `no kompas-row actor for ${id}`);
    return row;
}

function childNamed(actor, name) {
    if (actor.name === name) return actor;
    for (const child of actor.get_children()) {
        const found = childNamed(child, name);
        if (found) return found;
    }
    return null;
}

function rowParts(target, id) {
    const row = rowFor(target, id);
    return {
        kind: childNamed(row, 'kompas-row-kind')?.icon_name ?? null,
        description: childNamed(row, 'kompas-row-description')?.text ?? null,
    };
}

async function rowLayout() {
    const { alpha } = await requireTestWindows();
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await searchFor(target, 'Kompas Window', windowResultId(alpha));
        await searchFor(target, 'Kompas Window', WINDOW_APP_ID);
        const window = rowParts(target, windowResultId(alpha));
        const app = rowParts(target, WINDOW_APP_ID);
        assert(window.kind !== null && app.kind !== null, `kind icons: window ${window.kind}, app ${app.kind}`);
        assert(window.kind !== app.kind, `window and app rows share the kind icon ${window.kind}`);
        assert(window.description === 'Kompas Window App', `window row line 2: ${window.description}`);
        // The window app's desktop file has no Comment, so its row has one line.
        assert(app.description === null, `app row without a comment has line 2: ${app.description}`);

        await searchFor(target, 'Kompas Test App', APP_ID);
        const described = rowParts(target, APP_ID);
        const comment = 'Invented application for the headless shell test';
        assert(described.description === comment, `app row line 2: ${described.description}`);
    } finally {
        target.close();
    }
}

// The popup shows at most 8 results by default (max-results in the Kompas schema).
const MAX_ROWS = 8;

async function eightRowsFit() {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await searchFor(target, 'Kompas Test', APP_ID);
        const row = rowFor(target, APP_ID);
        await waitFor('the row to be laid out', () => row.has_allocation());
        const maxHeight = findActor('kompas-results').get_theme_node().get_max_height();
        assert(maxHeight > 0, `kompas-results has no max-height: ${maxHeight}`);
        assert(MAX_ROWS * row.height <= maxHeight + 0.5, `${MAX_ROWS} rows of ${row.height} px exceed the list's max-height of ${maxHeight} px`);
    } finally {
        target.close();
    }
}

function ctrlEnter(keyboard) {
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, Clutter.KEY_Return);
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
}

function windowAppWindows() {
    return Shell.AppSystem.get_default().lookup_app(WINDOW_APP_ID)?.get_windows() ?? [];
}

async function ctrlEnterNewWindow() {
    const { alpha, beta } = await requireTestWindows();
    const before = windowAppWindows();
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await searchFor(target, 'Kompas Window App', WINDOW_APP_ID);
            const index = target.resultIds.indexOf(WINDOW_APP_ID);
            for (let step = 0; step < index; step++) tapKey(keyboard, Clutter.KEY_Down);
            await waitFor(`row ${index} to be selected`, () => selectedRow() === index);
            ctrlEnter(keyboard);
            await waitFor('Ctrl+Enter to close the popup', () => !target.isOpen);
            await waitFor('the running app to open another window', () => windowAppWindows().length > before.length, CLIENT_LIMIT_MS);
        });
    } finally {
        target.close();
        // The client opens its two titled windows again; the later checks expect one of each.
        const extra = windowAppWindows().filter((window) => window !== alpha && window !== beta);
        for (const window of extra) window.delete(global.get_current_time());
        await waitFor('the extra windows to close', () => windowAppWindows().every((window) => window === alpha || window === beta), CLIENT_LIMIT_MS);
    }
}

async function ctrlEnterWindow() {
    const { alpha, beta } = await requireTestWindows();
    await focusWindow(alpha);
    const before = windowAppWindows().length;
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await searchFor(target, 'Window Beta', windowResultId(beta));
            assert(target.resultIds[0] === windowResultId(beta), `results: [${[...target.resultIds].join(', ')}]`);
            ctrlEnter(keyboard);
            await waitFor('Ctrl+Enter to close the popup', () => !target.isOpen);
            await waitFor('the Beta window to have focus', () => global.display.focus_window === beta);
            assert(windowAppWindows().length === before, 'Ctrl+Enter on a window result opened a window');
        });
    } finally {
        target.close();
    }
}

async function windowAboveApp() {
    const { alpha, beta } = await requireTestWindows();
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await searchFor(target, 'Kompas Window', WINDOW_APP_ID);
        const ids = [...target.resultIds];
        const app = ids.indexOf(WINDOW_APP_ID);
        const above = ids.slice(Math.max(0, app - 2), app).sort();
        const expected = [windowResultId(alpha), windowResultId(beta)].sort();
        assert(above.join() === expected.join(), `the rows right above ${WINDOW_APP_ID} are not its windows: [${ids.join(', ')}]`);
    } finally {
        target.close();
    }
}

async function windowEnter() {
    const { alpha, beta } = await requireTestWindows();
    await focusWindow(alpha);
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await searchFor(target, 'Window Beta', windowResultId(beta));
            assert(target.resultIds[0] === windowResultId(beta), `results: [${[...target.resultIds].join(', ')}]`);
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('Enter to close the popup', () => !target.isOpen);
            await waitFor('the Beta window to have focus', () => global.display.focus_window === beta);
        });
    } finally {
        target.close();
    }
}

async function windowClick() {
    const { alpha, beta } = await requireTestWindows();
    await focusWindow(beta);
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await withDevice(Clutter.InputDeviceType.POINTER_DEVICE, async (pointer) => {
            await searchFor(target, 'Window Alpha', windowResultId(alpha));
            const index = target.resultIds.indexOf(windowResultId(alpha));
            const row = findActors('kompas-row')[index];
            assert(row, `no kompas-row actor for result ${index}`);
            await waitFor('the row to be allocated', () => row.has_allocation());
            const extents = row.get_transformed_extents();
            await movePointer(pointer, Math.floor(extents.get_x() + extents.get_width() / 2), Math.floor(extents.get_y() + extents.get_height() / 2));
            sendButton(pointer, Clutter.ButtonState.PRESSED);
            sendButton(pointer, Clutter.ButtonState.RELEASED);
            await waitFor('the click to close the popup', () => !target.isOpen);
            await waitFor('the Alpha window to have focus', () => global.display.focus_window === alpha);
        });
    } finally {
        target.close();
    }
}

// NOTE: js/ui/windowManager.js (tag 51.2) keeps one empty workspace last, so after the move
// the shell may add another; the check only reads the window's and the active index.
async function windowWorkspace() {
    const { alpha, beta } = await requireTestWindows();
    const manager = global.workspace_manager;
    await focusWindow(beta);
    if (manager.get_n_workspaces() < 2) manager.append_new_workspace(false, global.get_current_time());
    alpha.change_workspace_by_index(1, false);
    const target = requirePopup();
    try {
        await waitFor('the Alpha window to move to workspace 1', () => alpha.get_workspace()?.index() === 1);
        assert(manager.get_active_workspace_index() === 0, `workspace ${manager.get_active_workspace_index()} is active, expected 0`);
        target.open();
        await waitFor('the popup to open', () => target.isOpen);
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await searchFor(target, 'Window Alpha', windowResultId(alpha));
            assert(target.resultIds[0] === windowResultId(alpha), `results: [${[...target.resultIds].join(', ')}]`);
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('workspace 1 to become active', () => manager.get_active_workspace_index() === 1);
            await waitFor('the Alpha window to have focus', () => global.display.focus_window === alpha);
        });
    } finally {
        target.close();
        alpha.change_workspace_by_index(0, false);
        manager.get_workspace_by_index(0).activate_with_focus(beta, global.get_current_time());
        await waitFor('workspace 0 to become active again', () => manager.get_active_workspace_index() === 0);
    }
}

function logLinesWith(text) {
    const [, bytes] = GLib.file_get_contents(GLib.getenv('KOMPAS_TEST_LOG'));
    return new TextDecoder().decode(bytes).split('\n').filter((line) => line.includes(text)).length;
}

// A result whose window closed after the search does nothing; Mutter warns on an unmanaged window.
async function windowClosed() {
    const { alpha, beta } = await requireTestWindows();
    await focusWindow(alpha);
    const warnings = logLinesWith('unmanaged window');
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await searchFor(target, 'Window Beta', windowResultId(beta));
            assert(target.resultIds[0] === windowResultId(beta), `results: [${[...target.resultIds].join(', ')}]`);
            beta.delete(global.get_current_time());
            await waitFor('the Beta window to close', () => testWindow(BETA_TITLE) === null);
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('Enter to close the popup', () => !target.isOpen);
        });
        assert(logLinesWith('unmanaged window') === warnings, 'Kompas activated the closed window');
    } finally {
        target.close();
    }
}

async function windowCleanup() {
    for (const title of [ALPHA_TITLE, BETA_TITLE]) testWindow(title)?.delete(global.get_current_time());
    await waitFor('the test windows to close', () => testWindow(ALPHA_TITLE) === null && testWindow(BETA_TITLE) === null);
}

async function overviewHides() {
    const { alpha, beta } = await requireTestWindows();
    await focusWindow(alpha);
    Main.overview.show();
    await waitFor('the overview to show', () => Main.overview.visible && !Main.overview.animationInProgress);
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open over the overview', () => target.isOpen);
    try {
        await searchFor(target, 'Window Beta', windowResultId(beta));
        const row = firstRow();
        assert(row, 'no kompas-row actor for the first result');
        row.emit('clicked', 1);
        await waitFor('the overview to hide after an activation', () => !Main.overview.visible);
        await waitFor('the Beta window to have focus', () => global.display.focus_window === beta);
    } finally {
        target.close();
        Main.overview.hide();
        await waitFor('the overview to finish hiding', () => !Main.overview.visible && !Main.overview.animationInProgress);
    }
}

const HISTORY_PATH = GLib.build_filenamev([GLib.get_user_data_dir(), 'kompas', 'history.json']);
const HISTORY_QUERY = 'Kompas';

function historyEntries() {
    if (!GLib.file_test(HISTORY_PATH, GLib.FileTest.EXISTS)) return [];
    const [, bytes] = GLib.file_get_contents(HISTORY_PATH);
    return JSON.parse(new TextDecoder().decode(bytes)).entries;
}

// Picks the lowest listed test app once and checks that the next search lists it higher,
// and that the file holds the pick with no more than the four fields of section 8.2.
async function pickHistory() {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    let before;
    try {
        await searchFor(target, HISTORY_QUERY, APP_ID);
        before = target.resultIds.indexOf(APP_ID);
        assert(before > 0, `${APP_ID} is already first: [${[...target.resultIds].join(', ')}]`);
        const row = rowFor(target, APP_ID);
        row.emit('clicked', 1);
        assert(!target.isOpen, 'popup is still open after activating a result');
    } finally {
        target.close();
    }
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await searchFor(target, HISTORY_QUERY, APP_ID);
        const after = target.resultIds.indexOf(APP_ID);
        assert(after < before, `${APP_ID} moved from row ${before} to row ${after}, expected higher`);
    } finally {
        target.close();
    }
    await waitFor('the history file to hold the pick', () =>
        historyEntries().some((entry) => entry.id === APP_ID && entry.prefix === 'kompas'),
    );
    for (const entry of historyEntries()) {
        const keys = Object.keys(entry).sort().join(',');
        assert(keys === 'count,id,lastPick,prefix', `a history entry has the fields ${keys}`);
    }
}

// The empty state (docs/architecture.md sections 5.7 and 8.4). Each check sets the setting
// it tests and restores the old value, and Kompas reads it when the popup opens.
const EMPTY_STATE_KEY = 'empty-state';
const SHELL_SCHEMA = 'org.gnome.shell';
const FAVOURITES_KEY = 'favorite-apps';
const UNKNOWN_APP_ID = 'kompas-unknown-app.desktop';

async function withEmptyState(value, body) {
    const settings = kompas().stateObj.getSettings();
    const old = settings.get_string(EMPTY_STATE_KEY);
    settings.set_string(EMPTY_STATE_KEY, value);
    try {
        await body();
    } finally {
        settings.set_string(EMPTY_STATE_KEY, old);
    }
}

async function openEmpty(target) {
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    return [...target.resultIds];
}

async function pickBySearch(target, query, id) {
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await searchFor(target, query, id);
        rowFor(target, id).emit('clicked', 1);
        assert(!target.isOpen, 'popup is still open after activating a result');
    } finally {
        target.close();
    }
}

// Earlier checks picked a provider result and windows that have closed since; neither shows.
async function emptyStateRecent() {
    const settings = kompas().stateObj.getSettings();
    const fallback = settings.get_default_value(EMPTY_STATE_KEY).unpack();
    assert(fallback === 'recent', `${EMPTY_STATE_KEY} defaults to ${fallback}, expected recent`);
    const open = new Set(global.display.list_all_windows().map(windowResultId));
    const picked = historyEntries().map((entry) => entry.id);
    assert(picked.some((id) => id.startsWith('provider:')), 'no provider pick in the history');
    assert(picked.some((id) => id.startsWith('window:') && !open.has(id)), 'no closed window in the history');
    await withEmptyState('recent', async () => {
        const target = requirePopup();
        await pickBySearch(target, 'Kompas Launch', LAUNCH_ID);
        await pickBySearch(target, 'Kompas Test', APP_ID);
        let ids;
        try {
            ids = await openEmpty(target);
            const listed = `the empty state lists [${ids.join(', ')}]`;
            assert(ids[0] === APP_ID && ids[1] === LAUNCH_ID, `${listed}, expected ${APP_ID} then ${LAUNCH_ID}`);
            assert(ids.length <= 5, `${listed}, more than 5`);
            assert(new Set(ids).size === ids.length, `${listed}, with a result twice`);
            assert(!ids.some((id) => id.startsWith('provider:')), `${listed}, with a provider result`);
            assert(!ids.some((id) => id.startsWith('window:') && !open.has(id)), `${listed}, with a closed window`);
            rowFor(target, LAUNCH_ID).emit('clicked', 1);
            assert(!target.isOpen, 'popup is still open after activating an empty state row');
        } finally {
            target.close();
        }
        await waitFor('the history file to hold the empty state pick under the empty prefix', () =>
            historyEntries().some((entry) => entry.id === LAUNCH_ID && entry.prefix === ''),
        );
        try {
            ids = await openEmpty(target);
            assert(ids[0] === LAUNCH_ID, `the empty state lists [${ids.join(', ')}], expected ${LAUNCH_ID} first`);
        } finally {
            target.close();
        }
    });
    // Both launches of the launch app create the marker; later checks start without it.
    await waitFor('the launched app to create its marker file', () => GLib.file_test(LAUNCH_MARKER, GLib.FileTest.EXISTS));
    Gio.File.new_for_path(LAUNCH_MARKER).delete(null);
}

async function emptyStateNothing() {
    await withEmptyState('nothing', async () => {
        const target = requirePopup();
        try {
            const ids = await openEmpty(target);
            assert(ids.length === 0, `the empty state lists [${ids.join(', ')}], expected nothing`);
            assert(findActors('kompas-row').length === 0, 'a kompas-row actor is on the stage');
            assert(!findActor('kompas-results').visible, 'the result list is visible');
        } finally {
            target.close();
        }
    });
}

// An unknown id and a NoDisplay app are dropped, and an id given twice shows once.
async function emptyStateFavourites() {
    const shell = new Gio.Settings({ schema_id: SHELL_SCHEMA });
    const old = shell.get_strv(FAVOURITES_KEY);
    shell.set_strv(FAVOURITES_KEY, [APP_ID, UNKNOWN_APP_ID, HIDDEN_ID, LAUNCH_ID, APP_ID]);
    try {
        await withEmptyState('favourites', async () => {
            const target = requirePopup();
            try {
                const ids = await openEmpty(target);
                assert(ids.join(',') === `${APP_ID},${LAUNCH_ID}`, `the empty state lists [${ids.join(', ')}], expected ${APP_ID} and ${LAUNCH_ID}`);
            } finally {
                target.close();
            }
        });
    } finally {
        shell.set_strv(FAVOURITES_KEY, old);
    }
}

// An empty state that throws is logged by name and leaves the list empty; typing still searches.
async function emptyStateThrows() {
    const { EmptyStateSource } = await import(`${kompas().dir.get_uri()}/sources/empty-state.js`);
    const original = EmptyStateSource.prototype.items;
    EmptyStateSource.prototype.items = () => {
        throw new Error(`${THROW_MARKER}: empty state`);
    };
    const before = kompasLogLines('empty state failed');
    const target = requirePopup();
    try {
        const ids = await openEmpty(target);
        assert(ids.length === 0, `the empty state lists [${ids.join(', ')}] after it threw`);
        await waitFor('a Kompas log line for the empty state', () => kompasLogLines('empty state failed') > before);
        assert(kompasLogLines(THROW_MARKER) === 0, 'a Kompas log line carries the error message');
        await searchFor(target, 'Kompas Test', APP_ID);
    } finally {
        target.close();
        EmptyStateSource.prototype.items = original;
    }
}

// Paste back (docs/architecture.md section 7.2) and its prototype (#42). scripts/test-shell.fish writes
// both apps; each writes what it received to a file in the throwaway home.
const PASTE_ENTRY_APP = 'local.kompas.PasteEntry.desktop';
const PASTE_TERMINAL_APP = 'local.kompas.PasteTerminal.desktop';
const PASTE_ENTRY_FILE = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-paste-entry']);
const PASTE_TERMINAL_FILE = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-paste-terminal']);
const PASTE_TEXT = '12.75';
const FOCUS_LIMIT_MS = 1000;
const CTRL_V = [[Clutter.KEY_Control_L], Clutter.KEY_v];

function readText(path) {
    if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return '';
    const [, bytes] = GLib.file_get_contents(path);
    return new TextDecoder().decode(bytes);
}

// Resolves with the milliseconds until `window` has the focus again, or rejects at the limit.
function waitForFocusWindow(window, limitMs) {
    if (global.display.focus_window === window) return Promise.resolve(0);
    const start = GLib.get_monotonic_time();
    return new Promise((resolve, reject) => {
        let timeoutId = 0;
        const signalId = global.display.connect('notify::focus-window', () => {
            if (global.display.focus_window !== window) return;
            global.display.disconnect(signalId);
            GLib.source_remove(timeoutId);
            resolve((GLib.get_monotonic_time() - start) / 1000);
        });
        timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, limitMs, () => {
            global.display.disconnect(signalId);
            reject(new Error(`${windowResultId(window)} did not get the focus back within ${limitMs} ms`));
            return GLib.SOURCE_REMOVE;
        });
    });
}

function pressCombo(keyboard, [modifiers, keyval]) {
    for (const modifier of modifiers) sendKey(keyboard, modifier, Clutter.KeyState.PRESSED);
    tapKey(keyboard, keyval);
    for (const modifier of [...modifiers].reverse()) sendKey(keyboard, modifier, Clutter.KeyState.RELEASED);
}

function hasSeatKeyboard() {
    const seat = global.stage.context.get_backend().get_default_seat();
    return seat.list_devices().some((device) => device.get_device_type() === Clutter.InputDeviceType.KEYBOARD_DEVICE);
}

// NOTE: lookup_device_capabilities in src/wayland/meta-wayland-seat.c (Mutter 51.2) gives the
// seat a keyboard only while a keyboard device exists. The headless shell has none, so a stand-in
// plays the desktop's physical keyboard; without it a fresh device's keys never reach a client.
async function withSeatKeyboard(body) {
    await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async () => {
        await waitFor('a keyboard on the seat', hasSeatKeyboard);
        await body();
    });
}

// Launches the app and returns its new window once it has the focus. The window is killed
// afterwards: the terminal would ask before it closes with cat still running.
async function withPasteTarget(appId, body) {
    const app = Shell.AppSystem.get_default().lookup_app(appId);
    assert(app, `${appId} is not installed`);
    const before = new Set(global.display.list_all_windows());
    const isNew = (window) => !before.has(window) && window.get_window_type() === Meta.WindowType.NORMAL;
    app.activate();
    let window = null;
    try {
        await waitFor(`a window of ${appId}`, () => {
            window = global.display.list_all_windows().find(isNew) ?? null;
            return window !== null;
        }, CLIENT_LIMIT_MS);
        await waitFor(`the ${appId} window to take the focus`, () => global.display.focus_window === window, CLIENT_LIMIT_MS);
        await body(window);
    } finally {
        if (window !== null && global.display.list_all_windows().includes(window)) {
            window.kill();
            await waitFor(`the ${appId} window to close`, () => !global.display.list_all_windows().includes(window), CLIENT_LIMIT_MS);
        }
    }
}

// The sequence of section 7.2: clipboard, close, focus back, then the keys from a new device.
async function pasteBack(window, text, combo) {
    await focusWindow(window);
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
    target.close();
    // NOTE: pushModal in js/ui/main.js (tag 51.2) grabs the stage and leaves Mutter's focus
    // window alone, so this resolves at once; the limit covers a window that lost the focus.
    const ms = await waitForFocusWindow(window, FOCUS_LIMIT_MS);
    say(`MEASURE paste focus back after ${ms.toFixed(1)} ms`);
    await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
        pressCombo(keyboard, combo);
    });
}

async function arrives(path, before, expected) {
    try {
        await waitFor(`${JSON.stringify(expected)} to arrive`, () => readText(path).slice(before.length) === expected);
    } catch (error) {
        throw new Error(`${describe(error)}; arrived ${JSON.stringify(readText(path).slice(before.length))}`);
    }
}

// Removes what an earlier check pasted, so the entry's file holds only this check's text.
function clearPasteEntryFile() {
    const file = Gio.File.new_for_path(PASTE_ENTRY_FILE);
    if (file.query_exists(null)) file.delete(null);
}

// Opens the popup over `window` and searches for the invented result with clipboardText.
async function openOverForClip(window) {
    await focusWindow(window);
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    const id = providerResultId(FAST_PROVIDER, CLIP_ID);
    await searchFor(target, CLIP_TERM, id);
    assert(target.resultIds[0] === id, `results: [${[...target.resultIds].join(', ')}]`);
    return target;
}

function seatKeyboards() {
    const seat = global.stage.context.get_backend().get_default_seat();
    return seat.list_devices().filter((device) => device.get_device_type() === Clutter.InputDeviceType.KEYBOARD_DEVICE).length;
}

// Paste back through Kompas (docs/architecture.md section 7.2): Enter on a stand-in keyboard,
// as a desktop's physical keyboard would press it, then Kompas's own keys. The stand-in settles
// only after Kompas disposed its device, so the settle keys never mix with the paste keys.
async function pasteThroughKompas(window, arrived) {
    resetTestProviders();
    await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
        await waitFor('the stand-in keyboard on the seat', hasSeatKeyboard);
        const keyboards = seatKeyboards();
        const target = await openOverForClip(window);
        try {
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('Enter to close the popup', () => !target.isOpen);
        } finally {
            target.close();
        }
        await arrived();
        await waitFor('Kompas to dispose its keyboard after the paste', () => seatKeyboards() === keyboards);
    });
}

async function pasteGtkEntry() {
    clearPasteEntryFile();
    await withPasteTarget(PASTE_ENTRY_APP, async (window) => {
        await pasteThroughKompas(window, () => arrives(PASTE_ENTRY_FILE, '', CLIP_TEXT));
        assert(testProviders.fast.activated.length === 0, 'paste back called ActivateResult');
    });
}

// The terminal rule reads the TerminalEmulator category of the window's app; Ctrl+V would
// deliver 0x16 instead of the text (paste-terminal-ctrl-v).
async function pasteTerminal() {
    await withPasteTarget(PASTE_TERMINAL_APP, async (window) => {
        const app = Shell.WindowTracker.get_default().get_window_app(window);
        const categories = app?.get_app_info()?.get_categories() ?? '';
        assert(categories.split(';').includes('TerminalEmulator'), `the terminal window's app ${app?.get_id()} has the categories ${categories}`);
        const before = readText(PASTE_TERMINAL_FILE);
        await pasteThroughKompas(window, () => arrives(PASTE_TERMINAL_FILE, before, CLIP_TEXT));
    });
}

// No stand-in keyboard: the seat has a keyboard only through the device Kompas creates when the
// popup opens, and the paste still arrives (docs/architecture.md section 7.2).
// A seat with no keyboard of its own gains one only through Kompas's device, and a client may
// bind it after the keys arrive (section 7.2), so Kompas leaves the text on the clipboard.
async function pasteNoSeatKeyboard() {
    clearPasteEntryFile();
    await withPasteTarget(PASTE_ENTRY_APP, async (window) => {
        await waitFor('no keyboard on the seat', () => !hasSeatKeyboard());
        resetTestProviders();
        const before = kompasLogLines('the seat had no keyboard of its own');
        const target = await openOverForClip(window);
        try {
            rowFor(target, providerResultId(FAST_PROVIDER, CLIP_ID)).emit('clicked', 1);
            assert(!target.isOpen, 'popup is still open after activating a result');
        } finally {
            target.close();
        }
        await waitFor('a Kompas log line for the seat without a keyboard', () => kompasLogLines('the seat had no keyboard of its own') > before);
        assert(kompasLogLines(CLIP_TEXT) === 0, 'a Kompas log line carries the clipboard text');
        await clipboardHolds(CLIP_TEXT);
        await waitFor('Kompas to dispose its keyboard', () => !hasSeatKeyboard());
        assert(readText(PASTE_ENTRY_FILE) === '', 'keys reached the window from a seat without a keyboard');
    });
}

// Reads the clipboard until it holds `expected`; St.Clipboard answers asynchronously.
async function clipboardHolds(expected) {
    let latest = null;
    let pending = false;
    await waitFor(`the clipboard to hold ${JSON.stringify(expected)}`, () => {
        if (!pending) {
            pending = true;
            St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_clipboard, text) => {
                latest = text;
                pending = false;
            });
        }
        return latest === expected;
    });
}

const PASTE_FALLBACK_LINE = 'paste back: the window did not get the focus back';

// The window closes while the popup is open: Kompas sends no keys, leaves the text on the
// clipboard and logs the reason without the text.
async function pasteFallback() {
    clearPasteEntryFile();
    const before = kompasLogLines(PASTE_FALLBACK_LINE);
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'kompas-test placeholder');
    // The stand-in keyboard keeps the seat-keyboard fallback out of the way of the focus one.
    await withSeatKeyboard(() =>
        withPasteTarget(PASTE_ENTRY_APP, async (window) => {
            resetTestProviders();
            const target = await openOverForClip(window);
            try {
                window.kill();
                await waitFor('the paste entry window to close', () => !global.display.list_all_windows().includes(window), CLIENT_LIMIT_MS);
                rowFor(target, providerResultId(FAST_PROVIDER, CLIP_ID)).emit('clicked', 1);
                assert(!target.isOpen, 'popup is still open after activating a result');
            } finally {
                target.close();
            }
            await waitFor('a Kompas log line for the paste fallback', () => kompasLogLines(PASTE_FALLBACK_LINE) > before);
            await clipboardHolds(CLIP_TEXT);
            assert(kompasLogLines(CLIP_TEXT) === 0, 'a Kompas log line carries the clipboard text');
        }),
    );
}

// Ctrl+V in a terminal sends the control character 0x16 to the program, never the clipboard.
async function pasteTerminalCtrlV() {
    await withSeatKeyboard(() =>
        withPasteTarget(PASTE_TERMINAL_APP, async (window) => {
            const before = readText(PASTE_TERMINAL_FILE);
            await pasteBack(window, PASTE_TEXT, CTRL_V);
            await arrives(PASTE_TERMINAL_FILE, before, '\u0016');
        }),
    );
}

// A keyboard that sent both settle modifiers cannot be settled, and says so. This device sent
// no event, so disposing it right away is safe.
async function settleNeedsFreeModifier() {
    const seat = global.stage.context.get_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    try {
        sentKeyvals.set(keyboard, new Set(SETTLE_MODIFIERS.map(([keyval]) => keyval)));
        let message = null;
        try {
            await settleKeyboard(keyboard);
        } catch (error) {
            message = describe(error);
        }
        assert(message?.includes('sent every settle modifier'), `settleKeyboard gave ${message}`);
    } finally {
        keyboard.run_dispose();
    }
}

// Result actions (docs/architecture.md section 7.1). Tab replaces the results with the selected
// result as a header and one row per action.
function actionHeaderName() {
    const header = findActors('kompas-action-header')[0];
    return header ? (childNamed(header, 'kompas-row-name')?.text ?? null) : null;
}

function actionLabels() {
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label')?.text ?? null);
}

function selectedAction() {
    return findActors('kompas-action-row').findIndex((row) => row.has_style_pseudo_class('selected'));
}

async function selectResult(keyboard, target, id) {
    const index = target.resultIds.indexOf(id);
    assert(index !== -1, `${id} is not listed: [${[...target.resultIds].join(', ')}]`);
    const from = Math.max(selectedRow(), 0);
    const key = index > from ? Clutter.KEY_Down : Clutter.KEY_Up;
    for (let step = 0; step < Math.abs(index - from); step++) tapKey(keyboard, key);
    await waitFor(`row ${index} to be selected`, () => selectedRow() === index);
    return index;
}

async function showActions(keyboard, name) {
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor(`the action list for ${name}`, () => actionHeaderName() === name);
}

async function runAction(keyboard, label) {
    const index = actionLabels().indexOf(label);
    assert(index !== -1, `no ${label} action: [${actionLabels().join(', ')}]`);
    for (let step = 0; step < index; step++) tapKey(keyboard, Clutter.KEY_Down);
    await waitFor(`${label} to be selected`, () => selectedAction() === index);
    tapKey(keyboard, Clutter.KEY_Return);
}

async function withOpenPopup(body) {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        await body(target);
    } finally {
        target.close();
    }
}

// The test app is not running, so it offers Open and New window, and no Quit.
async function actionListTab() {
    await withOpenPopup(async (target) => {
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await searchFor(target, 'Kompas', APP_ID);
            const index = await selectResult(keyboard, target, APP_ID);
            const results = target.resultIds.length;
            await showActions(keyboard, 'Kompas Test App');
            const labels = actionLabels().join(', ');
            assert(labels === 'Open, New window', `the action list shows [${labels}]`);
            assert(selectedAction() === 0, `action ${selectedAction()} is selected, expected the default`);
            assert(findActors('kompas-row').length === 0, 'result rows show beside the action list');
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select the second action', () => selectedAction() === 1);
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('Escape to show the results again', () => findActors('kompas-row').length === results);
            assert(target.isOpen, 'Escape in the action list closed the popup');
            assert(actionHeaderName() === null, 'the action header stays after Escape');
            assert(selectedRow() === index, `row ${selectedRow()} is selected after Escape, expected ${index}`);
            await showActions(keyboard, 'Kompas Test App');
            tapKey(keyboard, Clutter.KEY_Tab);
            await waitFor('Tab to show the results again', () => findActors('kompas-row').length === results);
            assert(selectedRow() === index, `row ${selectedRow()} is selected after Tab, expected ${index}`);
        });
    });
}

async function actionListTyping() {
    await withOpenPopup(async (target) => {
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await searchFor(target, 'Kompas Tes', APP_ID);
            await selectResult(keyboard, target, APP_ID);
            await showActions(keyboard, 'Kompas Test App');
            tapKey(keyboard, Clutter.KEY_t);
            await waitFor('typing to show the results again', () => actionHeaderName() === null && findActors('kompas-row').length > 0);
            assert(findActor('kompas-entry').get_text() === 'Kompas Test', `the entry holds ${findActor('kompas-entry').get_text()}`);
            assert(target.resultIds[0] === APP_ID, `results: [${[...target.resultIds].join(', ')}]`);
        });
    });
}

// A provider group arriving late keeps the rows before it, so a click on one is not lost.
async function lateResultsKeepRows() {
    await withOpenPopup(async (target) => {
        await searchFor(target, LATE_TERM, APP_ID);
        const row = rowFor(target, APP_ID);
        await waitFor('the fast provider group', () => target.resultIds.includes(providerResultId(FAST_PROVIDER, LATE_ID)));
        assert(rowFor(target, APP_ID) === row, 'the late group replaced the app row');
        assert(row.get_parent() !== null, 'the app row left the list');
    });
}

async function actionListSecondaryClick() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas', APP_ID);
        await withDevice(Clutter.InputDeviceType.POINTER_DEVICE, async (pointer) => {
            const row = rowFor(target, APP_ID);
            await waitFor('the row to be allocated', () => row.has_allocation());
            const extents = row.get_transformed_extents();
            await movePointer(pointer, Math.floor(extents.get_x() + extents.get_width() / 2), Math.floor(extents.get_y() + extents.get_height() / 2));
            sendButton(pointer, Clutter.ButtonState.PRESSED, Clutter.BUTTON_SECONDARY);
            sendButton(pointer, Clutter.ButtonState.RELEASED, Clutter.BUTTON_SECONDARY);
            await waitFor('a secondary click to show the action list', () => actionHeaderName() === 'Kompas Test App');
            assert(target.isOpen, 'a secondary click closed the popup');
            assert(selectedAction() === 0, `action ${selectedAction()} is selected, expected the default`);
        });
    });
}

async function actionAppNewWindow() {
    const { alpha, beta } = await requireTestWindows();
    const before = windowAppWindows().length;
    try {
        await withOpenPopup(async (target) => {
            await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
                await searchFor(target, 'Kompas Window App', WINDOW_APP_ID);
                await selectResult(keyboard, target, WINDOW_APP_ID);
                await showActions(keyboard, 'Kompas Window App');
                const labels = actionLabels().join(', ');
                assert(labels === 'Open, New window, Quit', `the running app's action list shows [${labels}]`);
                await runAction(keyboard, 'New window');
                await waitFor('New window to close the popup', () => !target.isOpen);
                await waitFor('the app to open another window', () => windowAppWindows().length > before, CLIENT_LIMIT_MS);
            });
        });
    } finally {
        const extra = windowAppWindows().filter((window) => window !== alpha && window !== beta);
        for (const window of extra) window.delete(global.get_current_time());
        await waitFor('the extra windows to close', () => windowAppWindows().every((window) => window === alpha || window === beta), CLIENT_LIMIT_MS);
    }
}

async function actionAppQuit() {
    await requireTestWindows();
    await withOpenPopup(async (target) => {
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await searchFor(target, 'Kompas Window App', WINDOW_APP_ID);
            await selectResult(keyboard, target, WINDOW_APP_ID);
            await showActions(keyboard, 'Kompas Window App');
            await runAction(keyboard, 'Quit');
            await waitFor('Quit to close the popup', () => !target.isOpen);
        });
    });
    await waitFor('Quit to close the app windows', () => windowAppWindows().length === 0, CLIENT_LIMIT_MS);
}

async function actionWindowClose() {
    const { beta } = await requireTestWindows();
    await withOpenPopup(async (target) => {
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await searchFor(target, 'Window Beta', windowResultId(beta));
            await selectResult(keyboard, target, windowResultId(beta));
            await showActions(keyboard, BETA_TITLE);
            const labels = actionLabels().join(', ');
            assert(labels === 'Switch, Close', `the window's action list shows [${labels}]`);
            await runAction(keyboard, 'Close');
            await waitFor('Close to close the popup', () => !target.isOpen);
        });
    });
    await waitFor('the Beta window to close', () => testWindow(BETA_TITLE) === null, CLIENT_LIMIT_MS);
}

// Copy calls ActivateResult first, then copies clipboardText, as the shell does.
async function providerCopy() {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'kompas-test placeholder');
    await withProviderQuery(CLIP_TERM, async (target) => {
        const id = providerResultId(FAST_PROVIDER, CLIP_ID);
        await searchFor(target, CLIP_TERM, id);
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await selectResult(keyboard, target, id);
            await showActions(keyboard, `Probe ${CLIP_ID}`);
            const labels = actionLabels().join(', ');
            assert(labels === 'Paste, Copy', `the action list shows [${labels}]`);
            await runAction(keyboard, 'Copy');
            await waitFor('Copy to close the popup', () => !target.isOpen);
        });
        await waitFor('ActivateResult on the clipboard result', () => testProviders.fast.activated.some((call) => call.id === CLIP_ID));
        await clipboardHolds(CLIP_TEXT);
    });
}

function filesResultId(uri) {
    return providerResultId(FILES_PROVIDER, uri);
}

// Shows the action list of a Files result, checks its labels and runs `label`, then `after`
// while the fakes still hold what the action did.
async function runFilesAction(uri, expectedLabels, label, after) {
    await withProviderQuery(FILES_TERM, async (target) => {
        const id = filesResultId(uri);
        await searchFor(target, FILES_TERM, id);
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            await selectResult(keyboard, target, id);
            await showActions(keyboard, `Probe ${uri}`);
            const labels = actionLabels().join(', ');
            assert(labels === expectedLabels, `the action list of ${uri} shows [${labels}]`);
            await runAction(keyboard, label);
            await waitFor(`${label} to close the popup`, () => !target.isOpen);
        });
        await after();
    });
}

async function filesShowInFiles() {
    await runFilesAction(FILES_URI, 'Open, Show in Files, Copy path', 'Show in Files', async () => {
        await waitFor('ShowItems on the file manager', () => fileManager.shown.length > 0);
        const [{ uris, startupId }] = fileManager.shown;
        assert(uris.join(' ') === FILES_URI && startupId === '', `ShowItems got [${uris.join(', ')}] and ${JSON.stringify(startupId)}`);
        assert(testProviders.files.activated.length === 0, 'Show in Files also called ActivateResult');
    });
}

// A file manager that refuses ShowItems: Kompas logs the D-Bus error name, without the path,
// and opens the result instead.
async function filesShowFallback() {
    const before = kompasLogLines(FILE_MANAGER_ERROR);
    await runFilesAction(FILES_FAIL_URI, 'Open, Show in Files, Copy path', 'Show in Files', async () => {
        await waitFor('ActivateResult after the refused ShowItems', () => testProviders.files.activated.some((call) => call.id === FILES_FAIL_URI));
        await waitFor(`a Kompas log line that names ${FILE_MANAGER_ERROR}`, () => kompasLogLines(FILE_MANAGER_ERROR) > before);
        assert(kompasLogLines('kompas-fail') === 0, 'a Kompas log line carries the path');
    });
}

async function filesCopyPath() {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'kompas-test placeholder');
    await runFilesAction(FILES_URI, 'Open, Show in Files, Copy path', 'Copy path', () => clipboardHolds(FILES_PATH));
}

// get_path() gives no path for a trash URI, so the result offers no Copy path.
async function filesNoPath() {
    await runFilesAction(FILES_TRASH_URI, 'Open, Show in Files', 'Open', async () => {
        await waitFor('ActivateResult on the trash result', () => testProviders.files.activated.some((call) => call.id === FILES_TRASH_URI));
    });
}

const CHECKS = [
    ['rapid-toggles', rapidToggles],
    ['show-hide-same-tick', showHideSameTick],
    ['close-on-focus-loss', closeOnFocusLoss],
    ['disable-while-open', disableWhileOpen],
    ['app-search', appSearch],
    ['launch-app', launchApp],
    ['hidden-app', hiddenApp],
    ['keyboard-navigation', keyboardNavigation],
    ['enter-activates', enterActivates],
    ['shortcut-toggles', shortcutToggles],
    ['click-outside', clickOutside],
    ['monitors-changed', monitorsChanged],
    ['shortcut-taken', shortcutTaken],
    ['enable-failure', enableFailure],
    ['gnome-shortcut-clash', gnomeShortcutClash],
    ['extension-shortcut-clash', extensionShortcutClash],
    ['portal-shortcut-clash', portalShortcutClash],
    ['window-search', windowSearch],
    ['window-by-app-name', windowByAppName],
    ['row-layout', rowLayout],
    ['eight-rows-fit', eightRowsFit],
    ['window-above-app', windowAboveApp],
    ['window-enter', windowEnter],
    ['ctrl-enter-window', ctrlEnterWindow],
    ['ctrl-enter-new-window', ctrlEnterNewWindow],
    ['window-click', windowClick],
    ['window-workspace', windowWorkspace],
    ['overview-hides', overviewHides],
    ['window-closed', windowClosed],
    ['window-cleanup', windowCleanup],
    ['provider-results', providerResults],
    ['provider-slow', providerSlow],
    ['provider-subsearch', providerSubsearch],
    ['provider-activate', providerActivate],
    ['provider-disabled', providerDisabled],
    ['provider-fails', providerFails],
    ['provider-not-running', providerNotRunning],
    ['source-throws', sourceThrows],
    ['activate-throws', activateThrows],
    ['pick-history', pickHistory],
    ['empty-state-recent', emptyStateRecent],
    ['empty-state-nothing', emptyStateNothing],
    ['empty-state-favourites', emptyStateFavourites],
    ['empty-state-throws', emptyStateThrows],
    ...settingsChecks({
        assert,
        waitFor,
        requirePopup,
        searchFor,
        findActor,
        setFixtureState,
        kompasDir: () => kompas().dir.get_uri(),
        settings: () => kompas().stateObj.getSettings(),
        uuid: KOMPAS_UUID,
    }),
    ['action-list-tab', actionListTab],
    ['action-list-typing', actionListTyping],
    ['late-results-keep-rows', lateResultsKeepRows],
    ['action-list-secondary-click', actionListSecondaryClick],
    ['action-app-new-window', actionAppNewWindow],
    ['action-app-quit', actionAppQuit],
    ['action-window-close', actionWindowClose],
    ['provider-copy', providerCopy],
    ['files-show-in-files', filesShowInFiles],
    ['files-show-fallback', filesShowFallback],
    ['files-copy-path', filesCopyPath],
    ['files-no-path', filesNoPath],
    ['paste-gtk-entry', pasteGtkEntry],
    ['paste-terminal', pasteTerminal],
    ['paste-no-seat-keyboard', pasteNoSeatKeyboard],
    ['paste-fallback', pasteFallback],
    ['paste-terminal-ctrl-v', pasteTerminalCtrlV],
    ['settle-needs-free-modifier', settleNeedsFreeModifier],
    ['window-cleanup-after-actions', windowCleanup],
];

function saveScreenshot(actor, name) {
    const [x, y] = actor.get_transformed_position();
    const [width, height] = actor.get_transformed_size();
    const left = Math.max(0, Math.floor(x) - SCREENSHOT_MARGIN);
    const top = Math.max(0, Math.floor(y) - SCREENSHOT_MARGIN);
    const right = Math.min(global.stage.width, Math.ceil(x + width) + SCREENSHOT_MARGIN);
    const bottom = Math.min(global.stage.height, Math.ceil(y + height) + SCREENSHOT_MARGIN);
    const file = Gio.File.new_for_path(GLib.build_filenamev([SCREENSHOT_DIR, `${name}.png`]));
    const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
    return new Promise((resolve, reject) => {
        // NOTE: shell-screenshot.c (tag 51.2) paints the stage to a buffer on demand, so the
        // popup only has to be laid out, not painted to the virtual monitor.
        new Shell.Screenshot().screenshot_area(left, top, right - left, bottom - top, stream, (shooter, result) => {
            try {
                shooter.screenshot_area_finish(result);
                stream.close(null);
                resolve();
            } catch (error) {
                reject(error);
            }
        });
    });
}

// The user session mode prefers dark; prefer-light gives the light style
// (getStyleVariant in js/ui/main.js, tag 51.2).
async function setColorScheme(scheme) {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    if (settings.get_string('color-scheme') === scheme) return;
    const context = St.ThemeContext.get_for_stage(global.stage);
    let reloaded = false;
    const id = context.connect('changed', () => {
        reloaded = true;
    });
    try {
        settings.set_string('color-scheme', scheme);
        await waitFor(`the theme to reload for ${scheme}`, () => reloaded);
    } finally {
        context.disconnect(id);
    }
}

// NOTE: st_widget_recompute_style (st-widget.c, tag 51.2) animates a style change, such as
// the selected row's background, only while animations are on.
async function setAnimations(enabled) {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    settings.set_boolean('enable-animations', enabled);
    await waitFor(`animations to be ${enabled ? 'on' : 'off'}`, () => St.Settings.get().enable_animations === enabled);
}

async function screenshots() {
    await requireTestWindows();
    await setAnimations(false);
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        // "Kompas" lists both test windows and the test apps, with and without a comment.
        await searchFor(target, 'Kompas', APP_ID);
        await searchFor(target, 'Kompas', WINDOW_APP_ID);
        const box = findActor('kompas-box');
        for (const [scheme, name] of [
            ['default', 'popup-dark'],
            ['prefer-light', 'popup-light'],
        ]) {
            await setColorScheme(scheme);
            await waitFor('the popup to be laid out', () => box.has_allocation());
            await saveScreenshot(box, name);
        }
    } finally {
        target.close();
        await setColorScheme('default');
        await setAnimations(true);
        await windowCleanup();
    }
}

// Two invented search providers on the shell's own session connection. The harness writes
// their .ini files and disables the host's providers in the throwaway settings.
const PROVIDER_BUS_NAME = 'local.kompas.TestProvider';
const PROVIDER_TERM = 'kompasprob';
const FAST_PROVIDER = 'kompas-test-app.desktop';
const SLOW_PROVIDER = 'kompas-launch-app.desktop';
const PROVIDER_XML = `<node><interface name="org.gnome.Shell.SearchProvider2">
<method name="GetInitialResultSet"><arg type="as" direction="in"/><arg type="as" direction="out"/></method>
<method name="GetSubsearchResultSet"><arg type="as" direction="in"/><arg type="as" direction="in"/><arg type="as" direction="out"/></method>
<method name="GetResultMetas"><arg type="as" direction="in"/><arg type="aa{sv}" direction="out"/></method>
<method name="ActivateResult"><arg type="s" direction="in"/><arg type="as" direction="in"/><arg type="u" direction="in"/></method>
<method name="LaunchSearch"><arg type="as" direction="in"/><arg type="u" direction="in"/></method>
</interface></node>`;

function providerResultId(desktopId, id) {
    return `provider:${desktopId}:${id}`;
}

// The fast provider answers at once; the slow one holds its answer until a check releases it.
// `answers` maps a term to the ids it finds; `extraMeta` adds meta keys for an id.
function makeProvider(answers, slow, extraMeta = () => ({})) {
    const state = { calls: [], activated: [], pending: [] };
    const answer = (terms) => answers.find(([term]) => terms.join(' ').includes(term))?.[1] ?? [];
    const reply = (invocation, terms) => {
        const found = answer(terms);
        if (slow && found.length > 0) state.pending.push({ invocation, found });
        else invocation.return_value(new GLib.Variant('(as)', [found]));
    };
    state.release = () => {
        for (const { invocation, found } of state.pending.splice(0)) invocation.return_value(new GLib.Variant('(as)', [found]));
    };
    const impl = {
        GetInitialResultSetAsync([terms], invocation) {
            state.calls.push('GetInitialResultSet');
            reply(invocation, terms);
        },
        GetSubsearchResultSetAsync([, terms], invocation) {
            state.calls.push('GetSubsearchResultSet');
            reply(invocation, terms);
        },
        GetResultMetasAsync([wanted], invocation) {
            const metas = wanted.map((id) => ({
                id: new GLib.Variant('s', id),
                name: new GLib.Variant('s', `Probe ${id}`),
                description: new GLib.Variant('s', 'Invented provider result'),
                ...extraMeta(id),
            }));
            invocation.return_value(new GLib.Variant('(aa{sv})', [metas]));
        },
        ActivateResultAsync([id, terms], invocation) {
            state.activated.push({ id, terms });
            invocation.return_value(null);
        },
        LaunchSearchAsync(_params, invocation) {
            invocation.return_value(null);
        },
    };
    state.exported = Gio.DBusExportedObject.wrapJSObject(PROVIDER_XML, impl);
    return state;
}

const BROKEN_TERM = 'kompasbroken';
const BROKEN_ERROR = 'local.kompas.Error.Broken';
const ABSENT_PROVIDER = 'local.kompas.TestWindow.desktop';
const ABSENT_BUS_NAME = 'local.kompas.AbsentProvider';

// Fails with a D-Bus error whose message must never reach the log.
function makeBrokenProvider() {
    const fail = (terms, invocation) => {
        if (terms.join(' ').includes(BROKEN_TERM)) invocation.return_dbus_error(BROKEN_ERROR, `secret detail ${BROKEN_TERM}`);
        else invocation.return_value(new GLib.Variant('(as)', [[]]));
    };
    const impl = {
        GetInitialResultSetAsync([terms], invocation) {
            fail(terms, invocation);
        },
        GetSubsearchResultSetAsync([, terms], invocation) {
            fail(terms, invocation);
        },
    };
    return Gio.DBusExportedObject.wrapJSObject(PROVIDER_XML, impl);
}

// Paste back and Copy read clipboardText, as Calculator and Characters send it.
const CLIP_TERM = 'kompasclip';
const CLIP_ID = 'clip-one';
// Apps match without case and the fast provider with it, so only late-results-keep-rows sends
// this query: it finds the test app at once and one provider result later.
const LATE_TERM = 'kompas test app';
const LATE_ID = 'late-one';
const CLIP_TEXT = 'Invented 12.75';

// The Files actions (docs/architecture.md section 7.1) need URI ids. The failing one makes the
// fake file manager refuse ShowItems.
const FILES_TERM = 'kompasfiles';
const FILES_PROVIDER = 'org.gnome.Nautilus.desktop';
const FILES_PATH = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-files', 'Invented notes.txt']);
const FILES_URI = GLib.filename_to_uri(FILES_PATH, null);
const FILES_TRASH_URI = 'trash:///kompas-invented.txt';
const FILES_FAIL_URI = GLib.filename_to_uri(GLib.build_filenamev([GLib.get_home_dir(), 'kompas-files', 'kompas-fail.txt']), null);

const testProviders = {
    fast: makeProvider(
        [
            [PROVIDER_TERM, ['probe-one', 'probe-two']],
            [CLIP_TERM, [CLIP_ID]],
            [LATE_TERM, [LATE_ID]],
        ],
        false,
        (id) => (id === CLIP_ID ? { clipboardText: new GLib.Variant('s', CLIP_TEXT) } : {}),
    ),
    slow: makeProvider([[PROVIDER_TERM, ['slow-one']]], true),
    files: makeProvider([[FILES_TERM, [FILES_URI, FILES_TRASH_URI, FILES_FAIL_URI]]], false),
};

const FILE_MANAGER_NAME = 'org.freedesktop.FileManager1';
const FILE_MANAGER_ERROR = 'local.kompas.Error.ShowItems';
const FILE_MANAGER_XML = `<node><interface name="org.freedesktop.FileManager1">
<method name="ShowItems"><arg type="as" direction="in"/><arg type="s" direction="in"/></method>
</interface></node>`;

// A fake file manager on the throwaway session bus; owning the name keeps D-Bus from starting
// the host's Nautilus for it.
const fileManager = { shown: [] };
fileManager.exported = Gio.DBusExportedObject.wrapJSObject(FILE_MANAGER_XML, {
    ShowItemsAsync([uris, startupId], invocation) {
        if (uris.some((uri) => uri.includes('kompas-fail'))) {
            invocation.return_dbus_error(FILE_MANAGER_ERROR, `refused ${uris.join(' ')}`);
            return;
        }
        fileManager.shown.push({ uris, startupId });
        invocation.return_value(null);
    },
});

// scripts/test-shell.fish gives the Files provider the host's object path for Nautilus.
function filesObjectPath() {
    const paths = GLib.get_system_data_dirs().map((dir) => GLib.build_filenamev([dir, 'gnome-shell', 'search-providers', 'kompas-files-provider.ini']));
    const path = paths.find((candidate) => GLib.file_test(candidate, GLib.FileTest.EXISTS));
    assert(path, `no kompas-files-provider.ini in ${paths.join(', ')}`);
    const file = new GLib.KeyFile();
    file.load_from_file(path, GLib.KeyFileFlags.NONE);
    return file.get_string('Shell Search Provider', 'ObjectPath');
}
const brokenProvider = makeBrokenProvider();

async function startTestProviders() {
    testProviders.fast.exported.export(Gio.DBus.session, '/local/kompas/TestProvider');
    testProviders.slow.exported.export(Gio.DBus.session, '/local/kompas/SlowProvider');
    brokenProvider.export(Gio.DBus.session, '/local/kompas/BrokenProvider');
    testProviders.files.exported.export(Gio.DBus.session, filesObjectPath());
    fileManager.exported.export(Gio.DBus.session, '/org/freedesktop/FileManager1');
    for (const name of [PROVIDER_BUS_NAME, FILE_MANAGER_NAME]) {
        let owned = false;
        Gio.bus_own_name_on_connection(Gio.DBus.session, name, Gio.BusNameOwnerFlags.NONE, () => {
            owned = true;
        }, null);
        await waitFor(`the bus name ${name}`, () => owned);
    }
}

function resetTestProviders() {
    for (const provider of Object.values(testProviders)) {
        provider.release();
        provider.calls.length = 0;
        provider.activated.length = 0;
    }
    fileManager.shown.length = 0;
}

async function withProviderQuery(query, body) {
    resetTestProviders();
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        target.setQuery(query);
        await body(target);
    } finally {
        target.close();
        resetTestProviders();
    }
}

async function providerResults() {
    await withProviderQuery('kompasprobe', async (target) => {
        await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-two'));
        const parts = rowParts(target, providerResultId(FAST_PROVIDER, 'probe-one'));
        assert(parts.kind === 'system-search-symbolic', `provider row kind icon: ${parts.kind}`);
        assert(parts.description === 'Invented provider result', `provider row line 2: ${parts.description}`);
    });
}

async function providerSlow() {
    await withProviderQuery('kompasprobe', async (target) => {
        const fastId = providerResultId(FAST_PROVIDER, 'probe-one');
        const slowId = providerResultId(SLOW_PROVIDER, 'slow-one');
        await searchFor(target, 'kompasprobe', fastId);
        await waitFor('the slow provider to hold a query', () => testProviders.slow.pending.length > 0);
        assert(!target.resultIds.includes(slowId), 'the slow result is listed before its provider answered');
        assert(selectedRow() === target.resultIds.indexOf(fastId), `row ${selectedRow()} is selected, not ${fastId}`);
        testProviders.slow.release();
        await searchFor(target, 'kompasprobe', slowId);
        // The slow group sorts first (Kompas Launch App), and the selection stays on its result.
        assert(selectedRow() === target.resultIds.indexOf(fastId), `the selection moved off ${fastId} to row ${selectedRow()}`);
    });
}

async function providerSubsearch() {
    await withProviderQuery('kompasprob', async (target) => {
        await searchFor(target, 'kompasprob', providerResultId(FAST_PROVIDER, 'probe-one'));
        target.setQuery('kompasprobe');
        await waitFor('a subsearch call', () => testProviders.fast.calls.includes('GetSubsearchResultSet'));
        await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-one'));
    });
}

async function providerActivate() {
    await withProviderQuery('kompasprobe', async (target) => {
        const id = providerResultId(FAST_PROVIDER, 'probe-one');
        await searchFor(target, 'kompasprobe', id);
        await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
            const index = target.resultIds.indexOf(id);
            for (let step = 0; step < index; step++) tapKey(keyboard, Clutter.KEY_Down);
            await waitFor(`row ${index} to be selected`, () => selectedRow() === index);
            tapKey(keyboard, Clutter.KEY_Return);
        });
        await waitFor('ActivateResult on the fast provider', () => testProviders.fast.activated.length > 0);
        const [{ id: activated, terms }] = testProviders.fast.activated;
        assert(activated === 'probe-one', `ActivateResult got ${activated}`);
        assert(terms.join(' ') === 'kompasprobe', `ActivateResult got the terms [${terms.join(', ')}]`);
    });
}

async function providerFails() {
    const before = kompasLogLines(BROKEN_ERROR);
    await withProviderQuery(BROKEN_TERM, async () => {
        await waitFor(`a Kompas log line that names ${BROKEN_ERROR}`, () => kompasLogLines(BROKEN_ERROR) > before);
        assert(kompasLogLines('secret detail') === 0, 'the log line carries the D-Bus error message');
    });
}

// Calls the absent provider the way Kompas does; the bus answers in order, so once this call
// failed, Kompas's earlier call for the same query has failed too.
function callAbsentProvider() {
    return new Promise((resolve) => {
        Gio.DBus.session.call(ABSENT_BUS_NAME, '/local/kompas/AbsentProvider', 'org.gnome.Shell.SearchProvider2', 'GetInitialResultSet',
            new GLib.Variant('(as)', [['kompasprobe']]), null, Gio.DBusCallFlags.NO_AUTO_START, -1, null, (connection, result) => {
                try {
                    connection.call_finish(result);
                    resolve('answered');
                } catch (error) {
                    resolve(error.matches(Gio.DBusError, Gio.DBusError.NAME_HAS_NO_OWNER) || error.matches(Gio.DBusError, Gio.DBusError.SERVICE_UNKNOWN) ? 'no owner' : describe(error));
                }
            });
    });
}

async function providerNotRunning() {
    const before = kompasLogLines(ABSENT_PROVIDER);
    await withProviderQuery('kompasprobe', async (target) => {
        await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-one'));
        const answer = await callAbsentProvider();
        assert(answer === 'no owner', `the absent provider's bus name answered: ${answer}`);
        await idle();
        assert(kompasLogLines(ABSENT_PROVIDER) === before, 'Kompas logged a provider that is not running');
    });
}

async function providerDisabled() {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.search-providers' });
    const disabled = settings.get_strv('disabled');
    settings.set_strv('disabled', [...disabled, FAST_PROVIDER]);
    try {
        await withProviderQuery('kompasprobe', async (target) => {
            await waitFor('the slow provider to hold a query', () => testProviders.slow.pending.length > 0);
            testProviders.slow.release();
            await searchFor(target, 'kompasprobe', providerResultId(SLOW_PROVIDER, 'slow-one'));
            assert(testProviders.fast.calls.length === 0, `the disabled provider got ${testProviders.fast.calls.join(', ')}`);
            assert(!target.resultIds.some((id) => id.startsWith(`provider:${FAST_PROVIDER}:`)), 'a disabled provider result is listed');
        });
    } finally {
        settings.set_strv('disabled', disabled);
    }
}

// The extension system imports extension.js by its file URI (_callExtensionInit in
// js/ui/extensionSystem.js, tag 51.2), and GJS keeps one module per URI, so this is the
// class Kompas uses. A check patches its prototype and restores it in `finally`.
async function kompasAppSource() {
    const { AppSource } = await import(`${kompas().dir.get_uri()}/sources/apps.js`);
    return AppSource;
}

async function withPatchedAppSearch(search, body) {
    const AppSource = await kompasAppSource();
    const original = AppSource.prototype.search;
    AppSource.prototype.search = function (query, limit) {
        return search.call(this, original, query, limit);
    };
    try {
        await body();
    } finally {
        AppSource.prototype.search = original;
    }
}

const THROW_MARKER = 'kompas-test refused';

// One source throws: Kompas logs it by name, without the typed text or the message, and the
// provider results still show.
async function sourceThrows() {
    const before = kompasLogLines('apps search failed');
    await withPatchedAppSearch(
        () => {
            throw new Error(`${THROW_MARKER}: kompasprobe`);
        },
        () =>
            withProviderQuery('kompasprobe', async (target) => {
                await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-one'));
                await waitFor('a Kompas log line for the apps search', () => kompasLogLines('apps search failed') > before);
                assert(kompasLogLines('kompasprobe') === 0, 'a Kompas log line carries the typed text');
                assert(kompasLogLines(THROW_MARKER) === 0, 'a Kompas log line carries the error message');
            }),
    );
}

// Enter on a result whose activate() throws closes the popup and logs the result id.
async function activateThrows() {
    const failure = `activating ${APP_ID} failed`;
    const before = kompasLogLines(failure);
    await withPatchedAppSearch(
        function (original, query, limit) {
            return original.call(this, query, limit).map((item) => ({
                ...item,
                activate() {
                    throw new Error(`${THROW_MARKER}: Kompas Test`);
                },
            }));
        },
        async () => {
            const target = requirePopup();
            target.open();
            await waitFor('the popup to open', () => target.isOpen);
            try {
                await searchFor(target, 'Kompas Test', APP_ID);
                await withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, async (keyboard) => {
                    const index = target.resultIds.indexOf(APP_ID);
                    for (let step = 0; step < index; step++) tapKey(keyboard, Clutter.KEY_Down);
                    await waitFor(`row ${index} to be selected`, () => selectedRow() === index);
                    tapKey(keyboard, Clutter.KEY_Return);
                    await waitFor('Enter to close the popup', () => !target.isOpen);
                });
                await waitFor(`a Kompas log line for ${APP_ID}`, () => kompasLogLines(failure) > before);
                assert(kompasLogLines('Kompas Test') === 0, 'a Kompas log line carries the typed text');
                assert(kompasLogLines(THROW_MARKER) === 0, 'a Kompas log line carries the error message');
            } finally {
                target.close();
            }
        },
    );
}

async function runChecks() {
    if (Main.layoutManager._startingUp) {
        await new Promise((resolve) => {
            const id = Main.layoutManager.connect('startup-complete', () => {
                Main.layoutManager.disconnect(id);
                resolve();
            });
        });
    }
    // The shell starts in the overview; the checks start from the desktop.
    Main.overview.hide();
    await waitFor('the overview to hide', () => !Main.overview.visible && !Main.overview.animationInProgress);
    await waitFor('Kompas to be active', () => kompas()?.state === ExtensionState.ACTIVE);
    await startTestProviders();

    for (const [name, check] of CHECKS) {
        try {
            await check();
            say(`PASS ${name}`);
        } catch (error) {
            say(`FAIL ${name}: ${describe(error)}`);
        }
    }
    if (SCREENSHOT_DIR) {
        try {
            await screenshots();
            say('PASS screenshots');
        } catch (error) {
            say(`FAIL screenshots: ${describe(error)}`);
        }
    }
    say('DONE');
}

export default class KompasTestExtension extends Extension {
    // Disabling Kompas re-enables this extension, so enable() runs more than once.
    #started = false;

    enable() {
        if (this.#started) return;
        this.#started = true;
        runChecks().catch((error) => {
            say(`FAIL harness: ${describe(error)}`);
            say('DONE');
        });
    }

    disable() {}
}
