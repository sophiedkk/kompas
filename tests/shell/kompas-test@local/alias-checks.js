// Aliases (docs/architecture.md section 10.10). Every alias and name here is invented.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { ANSWER_ID } from './answer-checks.js';
import { whileDisabled } from './caffeine-checks.js';
import { resetCalculator } from './fake-calculator.js';
import { PROVIDER_TERM, testProviders } from './fake-providers.js';
import {
    APP_ID,
    HISTORY_PATH,
    KOMPAS_UUID,
    PREFS_LIMIT_MS,
    WEB_ID,
    assert,
    childNamed,
    closePrefsWindows,
    findActors,
    idle,
    kompas,
    kompasActors,
    kompasLogLines,
    listed,
    logLines,
    passDisplay,
    popup,
    prefsWindows,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    sendKey,
    settings,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withSetting,
} from './helpers.js';
import { hasSeatKeyboard } from './paste-checks.js';
import { withPower } from './power-checks.js';
import { linkId } from './quick-link-checks.js';
import { withPrefsWindow } from './settings-checks.js';

const DARK_ID = 'command:dark-style';
const APP_NAME = 'Kompas Test App';
const SET_ALIAS = 'Set Alias…';
const LINK = 'https://aliased.invalid/';

function moduleUri(path) {
    return `${kompas().dir.get_uri()}/${path}`;
}

function aliasValue(entries) {
    return new GLib.Variant('a(sss)', entries);
}

function withAliases(entries, body) {
    return withSetting(settings(), 'aliases', aliasValue(entries), body);
}

function aliases() {
    return settings().get_value('aliases').deepUnpack();
}

function request() {
    return settings().get_value('prefs-request').recursiveUnpack();
}

function requestValue(time) {
    return new GLib.Variant('(sssx)', ['alias', APP_ID, APP_NAME, time]);
}

function badge(target, id) {
    return childNamed(rowFor(target, id), 'kompas-row-badge')?.text ?? null;
}

function actionLabels() {
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label').text);
}

async function showActions(keyboard, target, id) {
    await selectResult(keyboard, target, id);
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor('the action list', () => actionLabels().length > 0);
}

// Section 10.10: the whole query, without case, accents and outer spaces, lists its result
// first and selected, badged with the alias. Part of the alias does not.
async function aliasFirst() {
    await withAliases([['Zqé', APP_ID, APP_NAME]], () =>
        withOpenPopup(async (target) => {
            for (const query of ['Zqé', 'zqe', ' ZQE ']) {
                target.setQuery('');
                await searchFor(target, query, APP_ID);
                assert(target.resultIds[0] === APP_ID && selectedRow() === 0, `${query}: ${listed(target)}`);
                assert(badge(target, APP_ID) === 'Zqé', `the badge reads ${badge(target, APP_ID)}`);
                assert(target.resultIds.filter((id) => id === APP_ID).length === 1, listed(target));
            }
            target.setQuery('zq');
            await waitFor('part of the alias to list nothing', () => !target.resultIds.includes(APP_ID));
        }),
    );
}

// Section 10.10: the alias goes above an answer.
async function aliasAboveAnswer() {
    resetCalculator();
    try {
        await withAliases([['kompasroot(16)', APP_ID, APP_NAME]], () =>
            withOpenPopup(async (target) => {
                await searchFor(target, 'kompasroot(16)', ANSWER_ID);
                const order = target.resultIds.slice(0, 2).join();
                assert(order === [APP_ID, ANSWER_ID].join() && selectedRow() === 0, listed(target));
            }),
        );
    } finally {
        resetCalculator();
    }
}

// Section 6.4: a late provider answer keeps the row of the aliased result.
async function aliasRowKept() {
    try {
        await withAliases([[PROVIDER_TERM, APP_ID, APP_NAME]], () =>
            withOpenPopup(async (target) => {
                await searchFor(target, PROVIDER_TERM, APP_ID);
                await waitFor('the slow provider to be asked', () => testProviders.slow.pending.length > 0);
                const row = rowFor(target, APP_ID);
                const count = target.resultIds.length;
                testProviders.slow.release();
                await waitFor('the late results', () => target.resultIds.length > count);
                assert(target.resultIds[0] === APP_ID, listed(target));
                assert(rowFor(target, APP_ID) === row, 'the row of the aliased result was rebuilt');
            }),
        );
    } finally {
        testProviders.slow.release();
    }
}

// Section 10.10: a result with a badge of its own keeps it.
async function aliasOwnBadge() {
    await withAliases([['zqdim', DARK_ID, 'Dark Style']], () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'zqdim', DARK_ID);
            assert(target.resultIds[0] === DARK_ID, listed(target));
            assert(['On', 'Off'].includes(badge(target, DARK_ID)), `the badge reads ${badge(target, DARK_ID)}`);
        }),
    );
}

// Section 10.10: an alias of an app that is gone adds nothing.
async function aliasGoneApp() {
    await withAliases([['zqgone', 'kompas-gone.desktop', 'Invented Gone App']], () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'zqgone', WEB_ID);
            assert(target.resultIds.join() === WEB_ID && selectedRow() === -1, listed(target));
        }),
    );
}

// Section 10.10: the shell skips an alias that breaks a rule and logs a count, never a value.
async function aliasInvalidSkipped() {
    const entries = [
        ['', APP_ID, 'Zzsecret empty'],
        ['9zzsecret', APP_ID, 'Zzsecret digit'],
        ['zzsecret ', APP_ID, 'Zzsecret space'],
        ['z'.repeat(33), APP_ID, 'Zzsecret long'],
        ['zzsecretid', '', 'Zzsecret no id'],
        ['zqkept', APP_ID, APP_NAME],
        ['ZQKEPT', DARK_ID, 'Zzsecret taken'],
        ['zzsecretsecond', APP_ID, 'Zzsecret second'],
    ];
    await withAliases(entries, async () => {
        const line = 'aliases: skipped 7 invalid aliases';
        const before = kompasLogLines(line);
        await withOpenPopup(async (target) => {
            await searchFor(target, 'zqkept', APP_ID);
            assert(target.resultIds[0] === APP_ID, listed(target));
            await searchFor(target, 'zzsecretsecond', WEB_ID);
            assert(!target.resultIds.includes(APP_ID), 'a second alias of one result works');
        });
        await waitFor('a log line for the skipped aliases', () => kompasLogLines(line) > before);
        assert(kompasLogLines(line) === before + 1, 'the skipped aliases are logged more than once an opening');
        const lines = logLines('zzsecret') + logLines('Zzsecret') + logLines('zqkept');
        assert(lines === 0, `${lines} log lines hold a value of the setting`);
    });
}

// Section 10.10: the actions of a quick link end with Set Alias and Set Hotkey, and the
// search through one has neither.
async function aliasActionsOfLinks() {
    await withSetting(settings(), 'quick-links', new GLib.Variant('a(sss)', [['Zqlink Invented', 'zql', `${LINK}%s`]]), () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'zqlink', linkId(`${LINK}%s`));
            await withKeyboard(async (keyboard) => {
                await showActions(keyboard, target, linkId(`${LINK}%s`));
                assert(actionLabels().join(', ') === `Open, ${SET_ALIAS}, Set Hotkey…`, actionLabels().join(', '));
                tapKey(keyboard, Clutter.KEY_Escape);
                await waitFor('the results', () => actionLabels().length === 0);
                await searchFor(target, '!zql words', 'link-search');
                await showActions(keyboard, target, 'link-search');
                assert(!actionLabels().some((label) => label.startsWith('Set ')), actionLabels().join(', '));
            });
        }),
    );
}

// NOTE: lookup_device_capabilities in src/wayland/meta-wayland-seat.c (Mutter 51.2) gives the
// seat a keyboard only while a keyboard device exists, so one stands in before the window
// opens; without it a fresh device's first keys never reach the window.
export async function withStandInKeyboard(body) {
    await withKeyboard(async (keyboard) => {
        await waitFor('a keyboard on the seat', hasSeatKeyboard);
        await body(keyboard);
    });
}

// The window that has the keys, once the preferences have one.
export async function focusedPrefsWindow() {
    await waitFor('the preferences window to take the focus', () => prefsWindows().some((window) => global.display.focus_window === window), PREFS_LIMIT_MS);
    await idle();
}

function pickColor(x, y) {
    return new Promise((resolve) => {
        const screenshot = new Shell.Screenshot();
        screenshot.pick_color(x, y, (_source, result) => {
            resolve(screenshot.pick_color_finish(result)[1]);
        });
    });
}

// An open dialog dims its window, so the window's own background beside the header is darker
// than the light style's. A frame that shows it has its field focused, which the request
// key that the window emptied a moment earlier does not say.
export async function dialogDrawn() {
    const deadline = GLib.get_monotonic_time() + PREFS_LIMIT_MS * 1000;
    const [window] = prefsWindows();
    const { x, y } = window.get_frame_rect();
    while ((await pickColor(x + 20, y + 60)).red > 235) {
        assert(GLib.get_monotonic_time() < deadline, 'no dialog shows in the preferences window');
        await idle();
    }
}

// The window's own background, as dialogDrawn reads it, before a dialog dims it or after one left.
export async function windowUndimmed() {
    const deadline = GLib.get_monotonic_time() + PREFS_LIMIT_MS * 1000;
    const [window] = prefsWindows();
    const { x, y } = window.get_frame_rect();
    while ((await pickColor(x + 20, y + 60)).red <= 235) {
        assert(GLib.get_monotonic_time() < deadline, 'the preferences window is not drawn undimmed');
        await idle();
    }
}

// Types `text` over the field of the alias dialog and presses Enter, until it is saved. The
// shell cannot see when the window's process takes keys: a new dialog can lose the first
// ones though Mutter already gives its window the focus.
async function typeAlias(keyboard, text) {
    await focusedPrefsWindow();
    await dialogDrawn();
    let next = 0;
    await waitFor(
        `the alias ${text} to be saved`,
        () => {
            if (aliases().some(([alias]) => alias === text)) return true;
            if (GLib.get_monotonic_time() > next) {
                next = GLib.get_monotonic_time() + 2_000_000;
                sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
                tapKey(keyboard, Clutter.KEY_a);
                sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
                for (const char of text) tapKey(keyboard, char.codePointAt(0));
                tapKey(keyboard, Clutter.KEY_Return);
            }
            return false;
        },
        PREFS_LIMIT_MS,
    );
}

// A close that arrives while the saved dialog still animates away closes that dialog only, so
// the window gets one until it is gone.
export async function closeAfterDialog() {
    let next = 0;
    await waitFor(
        'the preferences window to close',
        () => {
            if (GLib.get_monotonic_time() > next) {
                next = GLib.get_monotonic_time() + 1_000_000;
                for (const window of prefsWindows()) window.delete(global.display.get_current_time_roundtrip());
            }
            return prefsWindows().length === 0;
        },
        PREFS_LIMIT_MS,
    );
}

function historyText() {
    try {
        const [, bytes] = GLib.file_get_contents(HISTORY_PATH);
        return new TextDecoder().decode(bytes);
    } catch {
        return '';
    }
}

// Section 10.10: Set Alias writes the request, closes the popup and opens the preferences,
// which empty the key and save what you type for that result. No pick is recorded.
async function aliasSetFromPopup() {
    await passDisplay(Gio.DBus.session);
    const written = [];
    const watched = settings();
    const id = watched.connect('changed::prefs-request', () => written.push(watched.get_value('prefs-request').recursiveUnpack()));
    // GSettings reports changes of a key only once it was read.
    watched.get_value('prefs-request');
    try {
        await withAliases([], () => withStandInKeyboard(async (standIn) => {
            await withOpenPopup(async (target) => {
                await searchFor(target, 'kompas test app', APP_ID);
                await withKeyboard(async (keyboard) => {
                    await showActions(keyboard, target, APP_ID);
                    const at = actionLabels().indexOf(SET_ALIAS);
                    assert(at === actionLabels().length - 3, `the action list shows [${actionLabels().join(', ')}]`);
                    for (let step = 0; step < at; step++) tapKey(keyboard, Clutter.KEY_Down);
                    await waitFor(`${SET_ALIAS} to be selected`, () => findActors('kompas-action-row')[at].has_style_pseudo_class('selected'));
                    tapKey(keyboard, Clutter.KEY_Return);
                    await waitFor('the popup to close', () => !target.isOpen);
                });
            });
            try {
                const [kind, result, name, time] = written[0] ?? [];
                assert(kind === 'alias' && result === APP_ID && name === APP_NAME, `the request is ${written[0]}`);
                assert(Math.abs(Date.now() - time) < 30_000, `the request has the time ${time}`);
                await waitFor('the window to empty the request', () => request()[0] === '', PREFS_LIMIT_MS);
                await typeAlias(standIn, 'zqv');
                const saved = JSON.stringify(aliases());
                assert(saved === JSON.stringify([['zqv', APP_ID, APP_NAME]]), `the aliases are ${saved}`);
            } finally {
                await closeAfterDialog();
            }
            await withOpenPopup(async (target) => {
                await searchFor(target, 'zqv', APP_ID);
                assert(target.resultIds[0] === APP_ID && badge(target, APP_ID) === 'zqv', listed(target));
            });
        }));
        assert(!historyText().includes('set-alias') && !historyText().includes('kompas test app'), 'Set Alias recorded a pick');
    } finally {
        watched.disconnect(id);
    }
}

// Section 10.10: a window that is open already handles a request that arrives.
async function aliasRequestWhileOpen() {
    await withAliases([], () =>
        withStandInKeyboard((keyboard) =>
            withPrefsWindow(async () => {
                await focusedPrefsWindow();
                settings().set_value('prefs-request', requestValue(Date.now()));
                await waitFor('the window to empty the request', () => request()[0] === '', PREFS_LIMIT_MS);
                await typeAlias(keyboard, 'zqw');
                await closeAfterDialog();
            }),
        ),
    );
}

// Section 10.10: a request older than 30 seconds is emptied and opens nothing. A close closes
// an open dialog before its window, so one close ends the window only without a dialog.
async function aliasOldRequest() {
    await withAliases([], () =>
        withSetting(settings(), 'prefs-request', requestValue(Date.now() - 31_000), () =>
            withPrefsWindow(async (window) => {
                await waitFor('the window to empty the request', () => request()[0] === '', PREFS_LIMIT_MS);
                await focusedPrefsWindow();
                window.delete(global.display.get_current_time_roundtrip());
                await waitFor('one close to end the window, which has no dialog', () => prefsWindows().length === 0, PREFS_LIMIT_MS);
            }),
        ),
    );
}

// Section 10.10: the preferences window loads with broken and gone aliases, and logs no value.
async function aliasPreferences() {
    await withAliases(
        [
            ['zzsecret', 'kompas-gone.desktop', 'Invented & <plain>'],
            ['', '', ''],
            ['9zzsecret', APP_ID, 'Zzsecret broken'],
        ],
        () =>
            withPrefsWindow(() => {
                assert(logLines('zzsecret') + logLines('Zzsecret') === 0, 'a log line holds a value');
            }),
    );
}

// Section 10.10: a quick link resolves with the popup closed, from the setting as it is then.
async function aliasResolvesLinkClosed() {
    const { QuickLinkSource } = await import(moduleUri('sources/quick-links.js'));
    assert(!popup().isOpen, 'the popup is open');
    const source = new QuickLinkSource(settings());
    const links = (name) => new GLib.Variant('a(sss)', [[name, '', LINK], ['', '', 'https://broken.invalid/']]);
    try {
        await withSetting(settings(), 'quick-links', links('Invented first'), () => {
            assert(source.resolve(linkId(LINK))?.item.name === 'Invented first', 'the link did not resolve');
            assert(source.resolve(linkId('https://broken.invalid/')) === null, 'a broken link resolved');
            assert(source.resolve(linkId('https://unknown.invalid/')) === null, 'an unknown id resolved');
            settings().set_value('quick-links', links('Invented second'));
            assert(source.resolve(linkId(LINK))?.item.name === 'Invented second', 'resolve kept the old name');
        });
    } finally {
        source.destroy();
    }
}

// Section 10.10, with 10.8: the power commands know what is possible before the popup opens, so
// they resolve with it closed; one that is not possible does not.
async function aliasResolvesPowerClosed() {
    const { powerCommands } = await import(moduleUri('commands/power.js'));
    const { CommandSource } = await import(moduleUri('sources/commands.js'));
    await withPower({ can: { CanReboot: 0 } }, async () => {
        assert(!popup().isOpen, 'the popup is open');
        const source = new CommandSource(powerCommands(), () => {});
        try {
            await waitFor('Suspend to resolve', () => source.resolve('command:suspend') !== null);
            await waitFor('Power Off to resolve', () => source.resolve('command:power-off') !== null);
            assert(source.resolve('command:restart') === null, 'Restart resolved though it cannot run');
        } finally {
            source.destroy();
        }
    });
}

// Section 10.8, with 4.1: enable() asks what is possible, and disable() cancels the call.
async function aliasEnableAsksDisableCancels() {
    await withPower({ behaviour: { CanReboot: 'hold' } }, async (fake) => {
        const before = kompasLogLines('power: ');
        await whileDisabled(() => Promise.resolve());
        await waitFor('enable() to ask CanReboot', () => fake.power.pending.length === 1);
        assert(!popup().isOpen, 'the popup opened');
        assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
        try {
            await waitFor('Kompas to stop', () => popup() === null);
            fake.release();
            await idle();
            const left = kompasActors();
            assert(left.length === 0, `actors left after disable: ${left.join(', ')}`);
            assert(kompasLogLines('power: ') === before, 'a cancelled call is logged');
        } finally {
            Main.extensionManager.enableExtension(KOMPAS_UUID);
            await waitFor('Kompas to be back', () => popup() !== null && popup() !== undefined);
        }
    });
}

export const aliasChecks = [
    ['alias-first', aliasFirst],
    ['alias-above-answer', aliasAboveAnswer],
    ['alias-row-kept', aliasRowKept],
    ['alias-own-badge', aliasOwnBadge],
    ['alias-gone-app', aliasGoneApp],
    ['alias-invalid-skipped', aliasInvalidSkipped],
    ['alias-actions-of-links', aliasActionsOfLinks],
    ['alias-set-from-popup', aliasSetFromPopup],
    ['alias-request-while-open', aliasRequestWhileOpen],
    ['alias-old-request', aliasOldRequest],
    ['alias-preferences', aliasPreferences],
    ['alias-resolves-link-closed', aliasResolvesLinkClosed],
    ['alias-resolves-power-closed', aliasResolvesPowerClosed],
    ['alias-enable-disable', aliasEnableAsksDisableCancels],
];
