// Checks for the monitor Kompas shows on (docs/architecture.md section 5.3). They run alone, with
// `--monitors`, in a session with a second monitor of 800 by 600 to the right of the first.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    assert,
    findActor,
    idle,
    kompas,
    movePointer,
    requirePopup,
    searchFor,
    settings,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withPointer,
    withSetting,
} from './helpers.js';
import { J, pressHotkey, withHotkeys } from './hotkey-helpers.js';
import { assertPopupFits } from './layout-helpers.js';
import { withCopiedMessage, withOsd } from './osd-helpers.js';
import { text, withRunnable, withScriptHotkey } from './script-helpers.js';
import { snippetId, withSnippets } from './snippet-helpers.js';
import { focusWindow, requireTestWindows, windowCleanup } from './window-helpers.js';

const SECOND = 1;
const GONE_ID = 'kompas-unknown-app.desktop';
const GONE_LABEL = "This shortcut's result is no longer available";
const GONE_ICON = 'input-keyboard-symbolic';
const SNIPPET = ['monitor-note', 'Qvortrup Monitor Note', 'Invented text for the second monitor'];

function callDisplayConfig(method, parameters) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(
            'org.gnome.Mutter.DisplayConfig',
            '/org/gnome/Mutter/DisplayConfig',
            'org.gnome.Mutter.DisplayConfig',
            method,
            parameters,
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (bus, result) => {
                try {
                    resolve(bus.call_finish(result).recursiveUnpack());
                } catch (error) {
                    reject(error);
                }
            }
        );
    });
}

// NOTE: ApplyMonitorsConfig in data/dbus-interfaces/org.gnome.Mutter.DisplayConfig.xml (Mutter
// tag 51.2): a monitor no logical monitor names is off, and method 1 is a temporary one.
async function showMonitors(count) {
    const [serial, monitors] = await callDisplayConfig('GetCurrentState', null);
    let x = 0;
    const logical = monitors.slice(0, count).map(([[connector], modes], index) => {
        const [mode, width] = modes[0];
        const placed = [x, 0, 1, 0, index === 0, [[connector, mode, {}]]];
        x += width;
        return placed;
    });
    await callDisplayConfig('ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [serial, 1, logical, {}]));
    await waitFor(`${count} monitors`, () => Main.layoutManager.monitors.length === count);
}

async function withSecondUnplugged(body) {
    try {
        await showMonitors(1);
        await body();
    } finally {
        await showMonitors(2);
    }
}

// Opens the two test windows and gives the focus to one on monitor `index`.
async function focusWindowOn(index) {
    const { alpha } = await requireTestWindows();
    alpha.move_to_monitor(index);
    await waitFor(`the window to be on monitor ${index}`, () => alpha.get_monitor() === index);
    await focusWindow(alpha);
}

async function pointerOn(index) {
    const { x, y, width, height } = Main.layoutManager.monitors[index];
    await withPointer((pointer) => movePointer(pointer, x + Math.floor(width / 2), y + Math.floor(height / 2)));
    await waitFor(`the pointer to be on monitor ${index}`, () => global.display.get_current_monitor() === index);
}

async function noFocusedWindow() {
    await windowCleanup();
    await waitFor('no window to have the focus', () => global.display.focus_window === null);
}

// Where the popup's root and the box in it stand, against the monitor it should cover.
function assertOnMonitor(index) {
    const monitor = Main.layoutManager.monitors[index];
    const root = findActor('kompas-popup');
    const [, x, y] = root.get_fixed_position();
    const [width, height] = root.get_size();
    const got = `${x},${y} ${width}x${height}`;
    const wanted = `${monitor.x},${monitor.y} ${monitor.width}x${monitor.height}`;
    assert(got === wanted, `the popup covers ${got}, monitor ${index} is ${wanted}`);
    const [, , top] = findActor('kompas-box').get_fixed_position();
    assert(top === Math.floor(monitor.height / 6), `the box is ${top} px down`);
}

// The monitors whose OSD window shows.
function osdMonitors() {
    return Main.osdWindowManager._osdWindows.flatMap((osd, index) => (osd.visible ? [index] : []));
}

function assertOsdOn(index) {
    const shown = osdMonitors();
    assert(shown.join() === String(index), `the OSD shows on monitors [${shown.join()}], wanted ${index}`);
}

// Section 5.3: the focused window's monitor wins over the pointer's, and sizes follow it.
async function monitorFocusedWindow() {
    try {
        await pointerOn(0);
        await focusWindowOn(SECOND);
        await withSetting(settings(), 'popup-width', new GLib.Variant('u', 80), () =>
            withOpenPopup(async () => {
                assertOnMonitor(SECOND);
                const box = findActor('kompas-box');
                await waitFor('the box to be allocated', () => box.has_allocation());
                const limit = Math.floor(Main.layoutManager.monitors[SECOND].width * 0.9);
                assert(box.width <= limit + 1, `the box is ${box.width} px on a monitor that allows ${limit}`);
            })
        );
    } finally {
        await windowCleanup();
    }
}

// Section 5.3: without a focused window the popup opens on the pointer's monitor.
async function monitorPointer() {
    await noFocusedWindow();
    for (const index of [SECOND, 0]) {
        await pointerOn(index);
        await withOpenPopup(async () => assertOnMonitor(index));
    }
}

// Section 5.3: over the overview the popup takes the primary monitor.
async function monitorOverview() {
    try {
        await focusWindowOn(SECOND);
        await pointerOn(SECOND);
        Main.overview.show();
        await waitFor('the overview to show', () => Main.overview.visible && !Main.overview.animationInProgress);
        await withOpenPopup(async () => assertOnMonitor(0));
    } finally {
        Main.overview.hide();
        await waitFor('the overview to hide', () => !Main.overview.visible && !Main.overview.animationInProgress);
        await windowCleanup();
    }
}

// Section 5.3: an overview that is closing no longer decides, so the popup opens where you work.
async function monitorOverviewCloses() {
    const forced = global.force_animations;
    try {
        await focusWindowOn(SECOND);
        // NOTE: AnimationsSettings in js/ui/main.js (tag 51.2) turns animations off under
        // software rendering unless this is set, and hide() then ends at once.
        global.force_animations = true;
        await waitFor('animations to be on', () => St.Settings.get().enable_animations);
        Main.overview.show();
        await waitFor('the overview to show', () => Main.overview.visible && !Main.overview.animationInProgress);
        Main.overview.hide();
        assert(Main.overview.visible, 'the overview hid at once, so the check saw nothing');
        await withOpenPopup(async () => assertOnMonitor(SECOND));
    } finally {
        Main.overview.hide();
        await waitFor('the overview to hide', () => !Main.overview.visible && !Main.overview.animationInProgress);
        global.force_animations = forced;
        await windowCleanup();
    }
}

// Section 5.3, and section 7.2: the message of the popup's action shows on the popup's monitor.
async function monitorPopupMessage() {
    await noFocusedWindow();
    await pointerOn(SECOND);
    const [id, , text] = SNIPPET;
    await withSnippets([SNIPPET], () =>
        withKeyboard((keyboard) =>
            withCopiedMessage(text, async () => {
                const target = requirePopup();
                target.open();
                await searchFor(target, 'qvortrup', snippetId(id));
                // The pointer leaves for the other monitor, which the message must not follow.
                await pointerOn(0);
                tapKey(keyboard, Clutter.KEY_Return);
                await waitFor('the popup to close', () => !target.isOpen);
            }).then(() => assertOsdOn(SECOND))
        )
    );
}

// Section 5.3, and section 10.10: a hotkey's message shows on the monitor you work on.
async function monitorHotkeyMessage() {
    await noFocusedWindow();
    await pointerOn(0);
    await withOpenPopup(async () => assertOnMonitor(0));
    await pointerOn(SECOND);
    await withHotkeys([[1, GONE_ID, 'Gone', J]], () =>
        withKeyboard(async (keyboard) => {
            await withOsd(GONE_LABEL, GONE_ICON, () => pressHotkey(keyboard, J));
            assertOsdOn(SECOND);
        })
    );
}

// Section 5.3: a monitor that goes away while the popup is open gives it another one.
async function monitorUnplugged() {
    try {
        await focusWindowOn(SECOND);
        await withOpenPopup(async (target) => {
            assertOnMonitor(SECOND);
            await withSecondUnplugged(async () => {
                assert(target.isOpen, 'removing the monitor closed the popup');
                await idle();
                assertOnMonitor(0);
            });
            // With the monitor back, the popup stands where the rule puts it for the window.
            const index = global.display.focus_window.get_monitor();
            assert(target.isOpen, 'adding the monitor closed the popup');
            assertOnMonitor(index);
        });
    } finally {
        await windowCleanup();
    }
}

// Section 5.3: on monitors-changed the open popup chooses again, by the window as it is then.
// The signal is sent by hand, after the focused window moved to the other monitor.
async function monitorChosenAgain() {
    try {
        await focusWindowOn(0);
        await withOpenPopup(async () => {
            assertOnMonitor(0);
            const window = global.display.focus_window;
            window.move_to_monitor(SECOND);
            await waitFor('the window to move', () => window.get_monitor() === SECOND);
            Main.layoutManager.emit('monitors-changed');
            assertOnMonitor(SECOND);
        });
    } finally {
        await windowCleanup();
    }
}

// Section 5.3: a message after the popup's monitor is gone shows on the primary one.
async function monitorGoneMessage() {
    await noFocusedWindow();
    await pointerOn(SECOND);
    await withOpenPopup(async () => assertOnMonitor(SECOND));
    const { showOsd } = await import(`${kompas().dir.get_uri()}/osd.js`);
    await withSecondUnplugged(async () => {
        await withOsd(GONE_LABEL, GONE_ICON, () => showOsd(new Gio.ThemedIcon({ name: GONE_ICON }), GONE_LABEL));
        assertOsdOn(0);
    });
}

// Section 5.3, and section 10.13: a hotkey that asks for a script's text opens the view on the
// monitor you work on.
async function monitorScriptText() {
    await noFocusedWindow();
    await pointerOn(SECOND);
    const name = 'zzmonitor-ask.sh';
    const contents = text('# kompas.title: Zqmonitor Invented', '# kompas.text: Zqhint monitor', 'true');
    await withRunnable({ name, contents }, async ({ standIn }) => {
        await withScriptHotkey(name, async (press) => {
            press();
            const target = requirePopup();
            await waitFor('the view', () => target.isOpen && findActor('kompas-entry').hint_text === 'Zqhint monitor');
            assertOnMonitor(SECOND);
            assert(standIn.calls().length === 0, 'the hotkey ran the script');
            target.close();
        });
    });
}

// Section 5.10: on a monitor 800 by 600 with text twice the size, the popup, its list and the
// preview pane fit, and the selected row stays in view.
async function monitorListFits() {
    await noFocusedWindow();
    await pointerOn(SECOND);
    await assertPopupFits(2, SECOND);
}

export const monitorChecks = [
    ['monitor-focused-window', monitorFocusedWindow],
    ['monitor-pointer', monitorPointer],
    ['monitor-overview', monitorOverview],
    ['monitor-overview-closes', monitorOverviewCloses],
    ['monitor-script-text', monitorScriptText],
    ['monitor-list-fits', monitorListFits],
    ['monitor-popup-message', monitorPopupMessage],
    ['monitor-hotkey-message', monitorHotkeyMessage],
    ['monitor-unplugged', monitorUnplugged],
    ['monitor-chosen-again', monitorChosenAgain],
    ['monitor-gone-message', monitorGoneMessage],
];
