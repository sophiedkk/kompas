// Checks for what Kompas needs of GNOME Shell (docs/architecture.md section 4.7).

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import * as DateUtils from 'resource:///org/gnome/shell/misc/dateUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as Screenshot from 'resource:///org/gnome/shell/ui/screenshot.js';
import * as ShellEntry from 'resource:///org/gnome/shell/ui/shellEntry.js';

import { assert, findActor, popup, tapKey, waitFor, withKeyboard, withOpenPopup } from './helpers.js';

// Each part outside the extensions guide that the code in src/ uses, by its object.
const MEMBERS = [
    ['Main', Main, ['actionMode', 'activateWindow', 'getStyleVariant', 'modalActorFocusStack', 'popModal', 'pushModal', 'screenshotUI']],
    ['Main.layoutManager', Main.layoutManager, ['addTopChrome', 'getWorkAreaForMonitor', 'monitors', 'overviewGroup', 'primaryIndex', 'removeChrome', 'uiGroup']],
    ['Main.messageTray', Main.messageTray, ['add', 'contains']],
    ['Main.osdWindowManager', Main.osdWindowManager, ['showOne']],
    ['Main.overview', Main.overview, ['hide', 'visible', 'visibleTarget']],
    ['Main.panel', Main.panel, ['closeCalendar']],
    ['Main.wm', Main.wm, ['addKeybinding', 'removeKeybinding']],
    ['dateUtils.js', DateUtils, ['formatTimeSpan']],
    ['messageTray.js', MessageTray, ['Notification', 'NotificationPolicy', 'Source']],
    ['screenshot.js', Screenshot, ['showScreenshotUI']],
    ['shellEntry.js', ShellEntry, ['addContextMenu']],
    ['Shell', Shell, ['App', 'AppSystem', 'AppUsage', 'WindowTracker']],
    ['Shell.ActionMode', Shell.ActionMode, ['NORMAL', 'OVERVIEW', 'POPUP']],
    ['Clutter', Clutter, ['Grab', 'KeyController', 'VirtualInputDevice']],
    ['Clutter.Actor', Clutter.Actor.prototype, ['add_action_full']],
    ['GObject.Object', GObject.Object.prototype, ['connectObject', 'disconnectObject']],
];

// Section 4.7: after a GNOME update this names what is gone, before the checks that need it fail.
function shellApi() {
    const gone = MEMBERS.flatMap(([name, owner, members]) =>
        members.filter((member) => owner?.[member] === undefined).map((member) => `${name}: ${member}`),
    );
    assert(gone.length === 0, `GNOME Shell lacks ${gone.join(', ')}`);
}

async function assertUsable() {
    assert(!popup().isOpen && !findActor('kompas-popup').visible, 'the popup stays over the screen');
    await withKeyboard((keyboard) =>
        withOpenPopup(async () => {
            tapKey(keyboard, Clutter.KEY_z);
            await waitFor('a typed letter', () => findActor('kompas-entry').get_text() === 'z');
        }),
    );
}

// Runs `body` while the shell's grabs have `method` throw.
async function withBrokenGrab(owner, method, body) {
    const own = Object.hasOwn(owner, method);
    const original = owner[method];
    let calls = 0;
    owner[method] = () => {
        calls++;
        throw new Error('kompas-test: an invented grab failure');
    };
    try {
        await body();
    } finally {
        if (own) owner[method] = original;
        else delete owner[method];
    }
    assert(calls > 0, `${method} was not called`);
}

// Section 4.7: when the shell does not take the grab back, the popup still hides, no grab is
// left, and the popup opens and takes keys again.
async function popFails() {
    const held = Main.modalActorFocusStack.length;
    popup().open();
    assert(Main.modalActorFocusStack.length === held + 1, 'the popup took no grab');
    const { grab } = Main.modalActorFocusStack.at(-1);
    await withBrokenGrab(Main.modalActorFocusStack, 'some', () => popup().close());
    assert(global.stage.get_grab_actor() === null, 'a grab is left');
    // The shell still counts the grab, which would keep later checks in its action mode.
    Main.popModal(grab);
    await assertUsable();
}

// Section 4.7: when the shell gives no grab, no layer stays over the screen.
async function pushFails() {
    await withBrokenGrab(global.stage, 'grab', () => popup().open());
    await assertUsable();
}

export const shellApiChecks = [
    ['shell-api', shellApi],
    ['popup-closes-when-the-pop-fails', popFails],
    ['popup-closes-when-the-push-fails', pushFails],
];
