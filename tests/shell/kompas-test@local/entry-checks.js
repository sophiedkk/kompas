// Checks for the entry's icons and its Copy and Paste menu inside Kompas's grab
// (docs/architecture.md sections 5.2 and 5.5).

import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    APP_ID,
    KOMPAS_UUID,
    assert,
    click,
    kompas,
    kompasActors,
    moveToCentre,
    popup,
    pressShortcut,
    requirePopup,
    searchFor,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withPointer,
    popupEntry,
} from './helpers.js';

// addContextMenu stores the menu on the entry (js/ui/shellEntry.js, tag 51.2).
function entryMenu() {
    const menu = popupEntry().menu;
    assert(menu, 'the entry has no context menu');
    return menu;
}

function focusInEntry() {
    const focus = global.stage.key_focus;
    return focus !== null && popupEntry().contains(focus);
}

function modals() {
    return Main.modalActorFocusStack.length;
}

// Section 5.2: the find icon always, the clear icon only with text, and both sized by Kompas's
// own stylesheet.
async function entryIcons() {
    await withOpenPopup(async (target) => {
        const find = popupEntry().primary_icon;
        assert(find?.name === 'kompas-entry-find', `the primary icon is ${find?.name}`);
        assert(find.icon_name === 'edit-find-symbolic', `the primary icon shows ${find.icon_name}`);
        assert(popupEntry().secondary_icon === null, 'the empty entry shows a secondary icon');
        await searchFor(target, 'Kompas', APP_ID);
        const clear = popupEntry().secondary_icon;
        assert(clear?.name === 'kompas-entry-clear', `the secondary icon is ${clear?.name}`);
        assert(clear.icon_name === 'edit-clear-symbolic', `the secondary icon shows ${clear.icon_name}`);
        for (const icon of [find, clear]) {
            const size = icon.get_theme_node().get_length('icon-size');
            assert(size > 0, `${icon.name} has no icon-size from the stylesheet`);
        }
    });
}

// Section 5.2: a click on the clear icon empties the entry and the popup stays open.
async function entryClearClick() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas', APP_ID);
        const clear = popupEntry().secondary_icon;
        assert(clear, 'no clear icon with text in the entry');
        await withPointer(async (pointer) => {
            await moveToCentre(pointer, clear);
            click(pointer);
            await waitFor('the clear icon to empty the entry', () => popupEntry().get_text() === '');
        });
        assert(target.isOpen, 'a click on the clear icon closed the popup');
        assert(popupEntry().secondary_icon === null, 'the empty entry still shows the clear icon');
        assert(focusInEntry(), 'the entry lost the key focus to the clear icon');
    });
}

// Section 5.5: a secondary click opens the menu with a grab above Kompas's, and Escape closes it
// with the popup, its action mode and its grab as before.
async function entryMenuInGrab() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas', APP_ID);
        const before = modals();
        const mode = Main.actionMode;
        const menu = entryMenu();
        await withPointer(async (pointer) => {
            await moveToCentre(pointer, popupEntry());
            click(pointer, Clutter.BUTTON_SECONDARY);
            await waitFor('a secondary click to open the entry menu', () => menu.isOpen);
        });
        assert(target.isOpen, 'opening the entry menu closed the popup');
        assert(modals() === before + 1, `${modals()} modal grabs with the menu open, expected ${before + 1}`);
        assert(menu.actor.contains(global.stage.key_focus), 'the open menu does not hold the key focus');
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('Escape to close the entry menu', () => !menu.isOpen);
        });
        assert(target.isOpen, 'closing the entry menu closed the popup');
        assert(modals() === before, `${modals()} modal grabs after the menu closed, expected ${before}`);
        assert(Main.actionMode === mode, `action mode is ${Main.actionMode} after the menu closed, expected ${mode}`);
        await waitFor('the key focus to return to the entry', focusInEntry);
        assert(popupEntry().get_text() === 'Kompas', `the entry holds ${popupEntry().get_text()}`);
    });
}

// Section 5.5: the toggle shortcut works in the menu's grab and closes the menu with the popup.
async function entryMenuShortcut() {
    const before = modals();
    await withOpenPopup(async (target) => {
        const menu = entryMenu();
        menu.open();
        await waitFor('the entry menu to open', () => menu.isOpen);
        assert(target.isOpen, 'opening the entry menu closed the popup');
        await withKeyboard(async (keyboard) => {
            pressShortcut(keyboard);
            await waitFor('the shortcut to close the popup', () => !target.isOpen);
        });
        assert(!menu.isOpen, 'the entry menu is open after the popup closed');
        assert(modals() === before, `${modals()} modal grabs after the popup closed, expected ${before}`);
        assert(Main.actionMode === Shell.ActionMode.NORMAL, `action mode is ${Main.actionMode} after the popup closed`);
    });
}

// Section 4.2 and section 5.5: disabling Kompas with the menu open leaves no grab and no menu actor.
async function entryMenuDisable() {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    const menu = entryMenu();
    menu.open();
    await waitFor('the entry menu to open', () => menu.isOpen);
    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
    try {
        await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
        assert(popup() === null, `popup is ${popup()} after disable, expected null`);
        assert(modals() === 0, `${modals()} modal grabs left after disable`);
        assert(Main.actionMode === Shell.ActionMode.NORMAL, `action mode is ${Main.actionMode} after disable`);
        const left = kompasActors();
        assert(left.length === 0, `actors left on the stage after disable: ${left.join(', ')}`);
    } finally {
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitFor('Kompas to become active again', () => kompas().state === ExtensionState.ACTIVE);
    }
    assert(popup(), 'popup missing after re-enable');
}

// Section 5.6: a long text, as a paste gives it, is cut at 4096 characters.
async function entryLongText() {
    await withOpenPopup(async (target) => {
        target.setQuery('a'.repeat(100_000));
        const { length } = popupEntry().get_text();
        assert(length === 4096, `the entry holds ${length} characters`);
    });
}

export const entryChecks = [
    ['entry-long-text', entryLongText],
    ['entry-icons', entryIcons],
    ['entry-clear-click', entryClearClick],
    ['entry-menu-in-grab', entryMenuInGrab],
    ['entry-menu-shortcut', entryMenuShortcut],
    ['entry-menu-disable', entryMenuDisable],
];
