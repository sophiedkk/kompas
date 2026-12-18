// Test driver for the headless shell harness (docs/architecture.md section 13.2).
// Plain JavaScript on purpose: it is never shipped and runs without a build step.
// It logs one line per check, `KOMPAS-TEST PASS <name>` or
// `KOMPAS-TEST FAIL <name>: <reason>`, then `KOMPAS-TEST DONE`.

import GLib from 'gi://GLib';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const KOMPAS_UUID = 'kompas@sophiedkk.github.io';
const APP_ID = 'kompas-test-app.desktop';
const LAUNCH_ID = 'kompas-launch-app.desktop';
const HIDDEN_ID = 'kompas-hidden-app.desktop';
// The harness writes the launch app's Exec line to create this file.
const LAUNCH_MARKER = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-launched']);
const WAIT_LIMIT_MS = 5000;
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
    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
    try {
        await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
        assert(popup() === null, `popup is ${popup()} after disable, expected null`);
        const left = kompasActors();
        assert(left.length === 0, `actors left on the stage after disable: ${left.join(', ')}`);
    } finally {
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitFor('Kompas to become active again', () => kompas().state === ExtensionState.ACTIVE);
    }
    assert(popup(), 'popup missing after re-enable');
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

function firstRow() {
    const rows = [];
    const visit = (actor) => {
        if (actor.name === 'kompas-row') rows.push(actor);
        for (const child of actor.get_children()) visit(child);
    };
    visit(global.stage);
    return rows[0];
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

const CHECKS = [
    ['rapid-toggles', rapidToggles],
    ['show-hide-same-tick', showHideSameTick],
    ['close-on-focus-loss', closeOnFocusLoss],
    ['disable-while-open', disableWhileOpen],
    ['app-search', appSearch],
    ['launch-app', launchApp],
    ['hidden-app', hiddenApp],
    ['enable-failure', enableFailure],
];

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

    for (const [name, check] of CHECKS) {
        try {
            await check();
            say(`PASS ${name}`);
        } catch (error) {
            say(`FAIL ${name}: ${describe(error)}`);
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
