// Checks for the extension lifecycle and the shortcut (docs/architecture.md sections 4 and 5).

import Clutter from 'gi://Clutter';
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
    pressShortcut,
    requirePopup,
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

// The xkb keycode of the K key, which the harness's layout puts on KEY_K (37) in
// linux/input-event-codes.h, plus 8 (meta_xkb_evdev_to_keycode, meta-xkb-utils.c, Mutter 51.2).
const K_KEYCODE = 37 + 8;

// NOTE: docs/architecture.md section 13.2: meta_prefs_add_keybinding (prefs.c, Mutter 51.2)
// only queues the rebuild of the binding table, so a press right after Kompas's enable() finds
// no handler (#126). get_keybinding_action reads the table a press reads.
async function waitForLiveShortcut() {
    const resolved = () => global.display.get_keybinding_action(K_KEYCODE, Clutter.ModifierType.MOD4_MASK);
    await waitFor(`Mutter to resolve Super+K to a binding for ${TOGGLE_KEY}`, () => resolved() !== Meta.KeyBindingAction.NONE);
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

export const lifecycleChecks = [
    ['rapid-toggles', rapidToggles],
    ['show-hide-same-tick', showHideSameTick],
    ['close-on-focus-loss', closeOnFocusLoss],
    ['disable-while-open', disableWhileOpen],
    ['shortcut-toggles', shortcutToggles],
    ['monitors-changed', monitorsChanged],
    ['shortcut-taken', shortcutTaken],
    ['enable-failure', enableFailure],
];
