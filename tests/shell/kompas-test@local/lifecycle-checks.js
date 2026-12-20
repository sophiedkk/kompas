// Checks for the extension lifecycle and the shortcut (docs/architecture.md sections 4 and 5).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    KOMPAS_UUID,
    TOGGLE_KEY,
    assert,
    describe,
    findActor,
    hasShortcut,
    idle,
    kompas,
    kompasActors,
    kompasLogLines,
    popup,
    requirePopup,
    sendKey,
    setFixtureState,
    tapKey,
    waitFor,
    waitForState,
    withKeyboard,
    withOpenPopup,
} from './helpers.js';

const TOGGLE_COUNT = 20;

// Section 4.4: state is committed first, so each toggle flips isOpen at once.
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

// Section 4.4: open() then close() in one tick, so withOpenPopup can't drive it.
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

// Section 5.5: losing key focus closes the popup.
async function closeOnFocusLoss() {
    await withOpenPopup(async (target) => {
        global.stage.set_key_focus(null);
        await waitFor('the popup to close after focus loss', () => !target.isOpen);
    });
}

// Section 4.2. The popup is destroyed while open, so withOpenPopup's close() would reach a
// destroyed popup.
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
        const probe = Main.wm.addKeybinding(TOGGLE_KEY, kompas().stateObj.getSettings(), Meta.KeyBindingFlags.NONE, Shell.ActionMode.NONE, () => {});
        if (probe !== Meta.KeyBindingAction.NONE) Main.wm.removeKeybinding(TOGGLE_KEY);
        assert(probe !== Meta.KeyBindingAction.NONE, `Mutter still holds ${TOGGLE_KEY} after disable`);
    } finally {
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitFor('Kompas to become active again', () => kompas().state === ExtensionState.ACTIVE);
    }
    assert(popup(), 'popup missing after re-enable');
}

// Super+slash is the schema default of kompas-toggle.
function pressShortcut(keyboard) {
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, Clutter.KEY_slash);
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
}

// The xkb keycode of the slash key, which the harness's layout puts on KEY_SLASH (53) in
// linux/input-event-codes.h, plus 8 (meta_xkb_evdev_to_keycode, meta-xkb-utils.c, Mutter 51.2).
const SLASH_KEYCODE = 53 + 8;

// NOTE: docs/architecture.md section 13.2: meta_prefs_add_keybinding (prefs.c, Mutter 51.2)
// only queues the rebuild of the binding table, so a press right after Kompas's enable() finds
// no handler (#126). get_keybinding_action reads the table a press reads.
async function waitForLiveShortcut() {
    const resolved = () => global.display.get_keybinding_action(SLASH_KEYCODE, Clutter.ModifierType.MOD4_MASK);
    await waitFor(`Mutter to resolve Super+slash to a binding for ${TOGGLE_KEY}`, () => resolved() !== Meta.KeyBindingAction.NONE);
}

// Section 5.4.
// NOTE: js/ui/windowManager.js (tag 51.2): _filterKeybinding blocks a binding whose allowed
// modes miss Main.actionMode, so a real key press shows the POPUP mode works.
async function shortcutToggles() {
    const modes = Main.wm._allowedKeybindings[TOGGLE_KEY] ?? 0;
    assert(modes & Shell.ActionMode.POPUP, `${TOGGLE_KEY} is allowed in modes ${modes}, without POPUP`);
    await waitForLiveShortcut();
    await withOpenPopup(async (target) => {
        assert(Main.actionMode === Shell.ActionMode.POPUP, `action mode is ${Main.actionMode} while open`);
        await withKeyboard(async (keyboard) => {
            pressShortcut(keyboard);
            await waitFor('the shortcut to close the popup', () => !target.isOpen);
            pressShortcut(keyboard);
            await waitFor('the shortcut to open the popup again', () => target.isOpen);
        });
    });
}

function fixedPosition(actor) {
    const [, x, y] = actor.get_fixed_position();
    return `${x},${y}`;
}

// Section 5.3. Moves the root off its place, so only the popup's own handler can put it back.
async function monitorsChanged() {
    const monitor = Main.layoutManager.primaryMonitor;
    const target = requirePopup();
    let root = null;
    await withOpenPopup(async () => {
        root = findActor('kompas-popup');
        const box = findActor('kompas-box');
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
    });
    root.set_position(17, 23);
    Main.layoutManager.emit('monitors-changed');
    assert(!target.isOpen, 'monitors-changed opened the closed popup');
    assert(fixedPosition(root) === '17,23', 'the closed popup still handles monitors-changed');
}

// Section 5.4.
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

// Section 4.1. Calls enable() directly so the expected throw stays out of the shell's error log.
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

const MEDIA_KEYS = 'org.gnome.settings-daemon.plugins.media-keys';
const CUSTOM_PATH = `/${MEDIA_KEYS.replaceAll('.', '/')}/custom-keybindings/kompas-test/`;

// Section 5.4. Sets an invented custom shortcut on Kompas's key in the throwaway settings.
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

// scripts/test-shell.fish installs both fixtures disabled. kompas-clash@local holds Kompas's
// keystroke in an `as` and an `s` key; kompas-unreadable@local has an uncompiled schema.
const CLASH_UUID = 'kompas-clash@local';
const UNREADABLE_UUID = 'kompas-unreadable@local';

// Section 5.4: each extension is logged once, and Kompas's own setting never.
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

// Section 5.4: a portal shortcut is logged once, also after the app's shortcuts change.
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

export const lifecycleChecks = [
    ['rapid-toggles', rapidToggles],
    ['show-hide-same-tick', showHideSameTick],
    ['close-on-focus-loss', closeOnFocusLoss],
    ['disable-while-open', disableWhileOpen],
    ['shortcut-toggles', shortcutToggles],
    ['monitors-changed', monitorsChanged],
    ['shortcut-taken', shortcutTaken],
    ['enable-failure', enableFailure],
    ['gnome-shortcut-clash', gnomeShortcutClash],
    ['extension-shortcut-clash', extensionShortcutClash],
    ['portal-shortcut-clash', portalShortcutClash],
];
