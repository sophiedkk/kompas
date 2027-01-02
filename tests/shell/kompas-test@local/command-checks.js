// Checks for command rows, the dark style command and the preferences command
// (docs/architecture.md sections 10.1 and 10.2). A dark style check sets `color-scheme` to the
// value it tests and restores the old one.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    withAppsOnly,
    APP_ID,
    KOMPAS_UUID,
    PREFS_LIMIT_MS,
    accessibleParts,
    assert,
    childNamed,
    closePrefsWindows,
    contrast,
    findActor,
    findActors,
    focusWindow,
    idle,
    kompas,
    listed,
    onPrefsCall,
    passDisplay,
    prefsWindows,
    requirePopup,
    requireTestWindows,
    rowFor,
    rowParts,
    searchFor,
    selectResult,
    selectedRow,
    setColorScheme,
    setHighContrast,
    settings,
    tapKey,
    waitFor,
    waitForLayout,
    waitForState,
    withEmptyState,
    withKeyboard,
    withOpenPopup,
    withSetting,
    actionsBeforeForget,
} from './helpers.js';

const COMMAND_ID = 'command:dark-style';
const DARK_APP_ID = 'kompas-dark-app.desktop';
const PREFS_ID = 'command:preferences';
const PREFS_ICON = 'preferences-system-symbolic';
const SETTINGS_APP_ID = 'kompas-settings-app.desktop';
const SCHEMA = 'org.gnome.desktop.interface';
const KEY = 'color-scheme';
const ICON = 'dark-mode-symbolic';

function interfaceSettings() {
    return new Gio.Settings({ schema_id: SCHEMA });
}

// Sets `color-scheme` to `value` while `body` runs, then restores the old value.
async function withColorScheme(value, body) {
    const settings = interfaceSettings();
    const old = settings.get_string(KEY);
    settings.set_string(KEY, value);
    try {
        await body(settings);
    } finally {
        settings.set_string(KEY, old);
    }
}

function badgeText(target, id = COMMAND_ID) {
    return childNamed(rowFor(target, id), 'kompas-row-badge')?.text ?? null;
}

function secondLine(target, id = COMMAND_ID) {
    return rowParts(target, id).description;
}

// Waits until the command's row shows `badge` and `description`.
function waitForRow(target, badge, description) {
    return waitFor(
        `the dark style row to show ${badge} and ${description}`,
        () => badgeText(target) === badge && secondLine(target) === description,
    );
}

async function pickWithEnter(target) {
    await searchFor(target, 'dark', COMMAND_ID);
    await withKeyboard(async (keyboard) => {
        await selectResult(keyboard, target, COMMAND_ID);
        tapKey(keyboard, Clutter.KEY_Return);
    });
    await waitFor('the popup to close after Enter', () => !target.isOpen);
}

// Section 10.1: typing "dark" lists the command with its badge and its second line, and a
// screen reader reads both with the row. Section 10.2: the icon is in the shell's resources.
// NOTE: StTextureCache adds /org/gnome/shell/icons to its icon theme (st-texture-cache.c, tag
// 51.2), where gnome-shell-icons.gresource keeps dark-mode-symbolic.
async function commandRow() {
    Gio.resources_get_info(`/org/gnome/shell/icons/scalable/actions/${ICON}.svg`, Gio.ResourceLookupFlags.NONE);
    await withColorScheme('default', () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'dark', COMMAND_ID);
            await waitForLayout(target, [COMMAND_ID]);
            assert(childNamed(rowFor(target, COMMAND_ID), 'kompas-row-name').text === 'Dark Style', 'the name is not "Dark Style"');
            assert(secondLine(target) === 'Turn on', `the second line is ${secondLine(target)} while dark style is off`);
            assert(badgeText(target) === 'Off', `the badge is ${badgeText(target)} while dark style is off`);
            const accessible = accessibleParts(rowFor(target, COMMAND_ID));
            assert(accessible.labelActor === 'Dark Style', `a screen reader names the row ${accessible.labelActor}`);
            assert(accessible.describedBy === 'Off', `a screen reader reads the badge ${accessible.describedBy}`);
            assert(accessible.description === 'Turn on', `a screen reader describes the tile as ${accessible.description}`);
            const icon = childNamed(rowFor(target, COMMAND_ID), 'kompas-row-icon').gicon.get_names();
            assert(icon.includes(ICON), `the row icon is [${icon.join(', ')}]`);
        }),
    );
    await withColorScheme('prefer-dark', () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'dark', COMMAND_ID);
            assert(secondLine(target) === 'Turn off', `the second line is ${secondLine(target)} while dark style is on`);
            assert(badgeText(target) === 'On', `the badge is ${badgeText(target)} while dark style is on`);
        }),
    );
}

// Section 5.12: a command shows its state under its name, in full and centred, in both text
// directions. The check sets the direction on Kompas's own root only, as the `rtl-padding`
// check does (section 13.2).
async function commandBadgeEnd() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'dark', COMMAND_ID);
        await waitForLayout(target, [COMMAND_ID]);
        const root = findActor('kompas-popup');
        const old = root.get_text_direction();
        const assertUnderName = (direction) => {
            const tile = rowFor(target, COMMAND_ID);
            const [badge, name, whole] = [childNamed(tile, 'kompas-row-badge'), childNamed(tile, 'kompas-row-name'), tile].map((actor) => actor.get_transformed_extents());
            const centre = (rect) => rect.get_x() + rect.get_width() / 2;
            assert(badge.get_y() >= name.get_y() + name.get_height(), `${direction}, the badge at y ${badge.get_y()} is not under the name`);
            assert(Math.abs(centre(badge) - centre(whole)) <= 1, `${direction}, the badge is centred at ${centre(badge)}, the tile at ${centre(whole)}`);
            const natural = childNamed(tile, 'kompas-row-badge').get_preferred_width(-1)[1];
            assert(badge.get_width() >= natural - 0.5, `${direction}, the badge has ${badge.get_width()} of ${natural} px`);
        };
        try {
            assertUnderName('left to right');
            root.set_text_direction(Clutter.TextDirection.RTL);
            await idle();
            await waitForLayout(target, [COMMAND_ID]);
            assertUnderName('right to left');
        } finally {
            root.set_text_direction(old);
        }
    });
}

// Section 10.1: "On" is the accent colour behind the accent text colour and "Off" a neutral
// surface, as the shell's `.button.default` and `.button` are, so the two get different style
// classes and different backgrounds, and the text reads against its own background (3:1, the
// WCAG 2.x minimum for large text and for UI components; the shell's own accent pair is 4.2:1
// in the default blue) on a selected and an unselected row, in dark, light and high contrast.
// "On" needs prefer-dark, which is a dark theme, so it has no light case.
async function commandBadgeStates() {
    const cases = [
        { scheme: 'default', high: false, state: 'off' },
        { scheme: 'prefer-dark', high: false, state: 'on' },
        { scheme: 'prefer-light', high: false, state: 'off' },
        { scheme: 'default', high: true, state: 'off' },
        { scheme: 'prefer-dark', high: true, state: 'on' },
    ];
    const settings = interfaceSettings();
    const old = settings.get_string(KEY);
    const oldContrast = St.Settings.get().high_contrast;
    try {
        const backgrounds = new Map();
        for (const { scheme, high, state } of cases) {
            await setColorScheme(scheme);
            await setHighContrast(high);
            await withOpenPopup(async (target) => {
                await searchFor(target, 'dark', COMMAND_ID);
                await withKeyboard(async (keyboard) => {
                    for (const selected of [false, true]) {
                        if (selected) await selectResult(keyboard, target, COMMAND_ID);
                        const label = `${state} badge in ${scheme}${high ? ' high contrast' : ''}, row ${selected ? '' : 'not '}selected`;
                        const badge = childNamed(rowFor(target, COMMAND_ID), 'kompas-row-badge');
                        const classes = badge.style_class.split(' ');
                        assert(classes.includes('default') === (state === 'on'), `the ${label} has the classes ${badge.style_class}`);
                        const node = badge.get_theme_node();
                        assert(node.get_background_color().alpha === 255, `the ${label} has a see-through background`);
                        const ratio = contrast(node.get_foreground_color(), node.get_background_color());
                        assert(ratio >= 3, `the ${label} has a text contrast of ${ratio.toFixed(2)}`);
                        const { red, green, blue, alpha } = node.get_background_color();
                        backgrounds.set(`${scheme}/${high}/${state}`, `${red},${green},${blue},${alpha}`);
                    }
                });
            });
        }
        for (const high of [false, true]) {
            const on = backgrounds.get(`prefer-dark/${high}/on`);
            const off = backgrounds.get(`default/${high}/off`);
            assert(on !== undefined && off !== undefined && on !== off, `the on and off badges share the background ${on} (high contrast ${high})`);
        }
    } finally {
        await setHighContrast(oldContrast);
        await setColorScheme(old);
    }
}

// Section 10.1, section 10.2: Enter on the row writes `color-scheme` and closes the popup, in
// both directions.
async function commandEnter() {
    await withColorScheme('default', async (settings) => {
        await withOpenPopup(pickWithEnter);
        await waitFor('color-scheme to become prefer-dark', () => settings.get_string(KEY) === 'prefer-dark');
        await withOpenPopup(pickWithEnter);
        await waitFor('color-scheme to become default', () => settings.get_string(KEY) === 'default');
    });
}

// Section 10.1: a command that ties with an app lists after it (section 8.1). Darkroom Photos
// is an invented app and Dark Style a command, and both start with "dark".
async function commandAfterApp() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'dark', COMMAND_ID);
        const ids = [...target.resultIds];
        assert(ids.indexOf(DARK_APP_ID) !== -1, `${DARK_APP_ID} is not listed: [${ids.join(', ')}]`);
        assert(ids.indexOf(DARK_APP_ID) < ids.indexOf(COMMAND_ID), `the command lists before the app of its tier: [${ids.join(', ')}]`);
    });
}

// Counts the calls of the `changed` that the command source hands to the engine, through its
// `open`, while `body` runs.
async function withChangedCount(body) {
    const { CommandSource } = await import(`${kompas().dir.get_uri()}/sources/commands.js`);
    const original = CommandSource.prototype.open;
    const count = { calls: 0 };
    CommandSource.prototype.open = function (changed) {
        return original.call(this, () => {
            count.calls++;
            changed();
        });
    };
    try {
        await body(count);
    } finally {
        CommandSource.prototype.open = original;
    }
}

// Section 6.4: a change made outside Kompas updates the open row, keeps it selected and leaves
// the rows before it alone. A change to another value of the same state (prefer-light is off,
// as default is) calls `changed()` no more. "app" lists the test apps by name and the command by
// its keyword "appearance", so the command is last.
async function commandFollowsState() {
    await withChangedCount((count) =>
        withColorScheme('default', (settings) => withAppsOnly([APP_ID], async () => {
            await withOpenPopup(async (target) => {
                await withKeyboard(async (keyboard) => {
                    await searchFor(target, 'app', COMMAND_ID);
                    await waitForRow(target, 'Off', 'Turn on');
                    const index = await selectResult(keyboard, target, COMMAND_ID);
                    assert(index > 0, `the command is row ${index}, expected one after an app`);
                    const appRow = rowFor(target, APP_ID);
                    settings.set_string(KEY, 'prefer-light');
                    await idle();
                    assert(count.calls === 0, `changed() ran ${count.calls} times for a change to prefer-light, which is still off`);
                    settings.set_string(KEY, 'prefer-dark');
                    await waitForRow(target, 'On', 'Turn off');
                    assert(count.calls === 1, `changed() ran ${count.calls} times for the change to on, expected 1`);
                    assert(target.isOpen, 'the popup closed on a state change');
                    assert(selectedRow() === index, `row ${selectedRow()} is selected after the change, expected ${index}`);
                    assert(target.resultIds[index] === COMMAND_ID, `the command moved: ${listed(target)}`);
                    assert(rowFor(target, APP_ID) === appRow, 'the app tile before the command was rebuilt');
                    settings.set_string(KEY, 'default');
                    await waitForRow(target, 'Off', 'Turn on');
                    assert(selectedRow() === index, `row ${selectedRow()} is selected after the change back, expected ${index}`);
                });
            });
        })),
    );
}

function actionLabels() {
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label')?.text ?? null);
}

// Section 7.1 and section 10.1: the action list offers the one explicit action, and running
// Turn On after the state turned on already leaves it on, where a toggle would turn it off.
async function commandActions() {
    await withColorScheme('default', async (settings) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, 'dark', COMMAND_ID);
            await withKeyboard(async (keyboard) => {
                await selectResult(keyboard, target, COMMAND_ID);
                tapKey(keyboard, Clutter.KEY_Tab);
                await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
                assert(actionsBeforeForget(actionLabels(), COMMAND_ID, 'dark').join(', ') === 'Turn On, Set Alias…, Set Hotkey…, Show Preview', `the action list shows [${actionLabels().join(', ')}]`);
                settings.set_string(KEY, 'prefer-dark');
                await idle();
                assert(actionsBeforeForget(actionLabels(), COMMAND_ID, 'dark').join(', ') === 'Turn On, Set Alias…, Set Hotkey…, Show Preview', 'the action list changed under the pointer or the keys');
                tapKey(keyboard, Clutter.KEY_Return);
                await waitFor('the popup to close', () => !target.isOpen);
            });
        });
        await idle();
        assert(settings.get_string(KEY) === 'prefer-dark', `color-scheme is ${settings.get_string(KEY)} after Turn On ran on a state that was on already`);
    });
}

// Section 5.7 and section 8.4: a command you picked shows in the empty state `recent` with its
// present state, and the row follows a change while the popup is open.
async function commandEmptyState() {
    await withColorScheme('default', async (settings) => {
        await withOpenPopup(pickWithEnter);
        await waitFor('color-scheme to become prefer-dark', () => settings.get_string(KEY) === 'prefer-dark');
        await withEmptyState('recent', async () => {
            await withOpenPopup(async (target) => {
                assert(target.resultIds[0] === COMMAND_ID, `the empty state lists ${listed(target)}, expected ${COMMAND_ID} first`);
                await waitForRow(target, 'On', 'Turn off');
                settings.set_string(KEY, 'default');
                await waitForRow(target, 'Off', 'Turn on');
                assert(target.resultIds[0] === COMMAND_ID, `the empty state lists ${listed(target)} after the change`);
            });
        });
    });
}

function hasColorSchemeHandler(settings) {
    const signal = GObject.signal_lookup('changed', Gio.Settings.$gtype);
    return GObject.signal_has_handler_pending(settings, signal, GLib.quark_from_string(KEY), false);
}

// Section 4.3 and section 4.2: the signal of the open popup goes when the popup closes, and
// nothing is left after disable(), even from an open popup. The check records the settings object
// that Kompas connects `changed::color-scheme` on, which is the one the command reads.
async function commandSignals() {
    const { SignalTracker } = await import(`${kompas().dir.get_uri()}/signal-tracker.js`);
    const original = SignalTracker.prototype.connect;
    const watched = [];
    SignalTracker.prototype.connect = function (emitter, signal, handler) {
        if (signal === `changed::${KEY}`) watched.push(emitter);
        return original.call(this, emitter, signal, handler);
    };
    try {
        const target = requirePopup();
        target.open();
        await waitFor('the popup to open', () => target.isOpen);
        assert(watched.length === 1, `Kompas connected ${watched.length} handlers on color-scheme when the popup opened`);
        assert(hasColorSchemeHandler(watched[0]), 'no handler on color-scheme while the popup is open');
        target.close();
        assert(!hasColorSchemeHandler(watched[0]), 'a handler on color-scheme is left after the popup closed');
        target.open();
        await waitFor('the popup to open again', () => target.isOpen);
        assert(watched.length === 2 && hasColorSchemeHandler(watched[1]), 'the second opening did not connect its handler');
        // Disposing drops every handler, so Kompas must have disconnected its own by then.
        const left = [];
        watched[1].run_dispose = function () {
            left.push(hasColorSchemeHandler(this));
            GObject.Object.prototype.run_dispose.call(this);
        };
        assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
        await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
        assert(left.join() === 'false', `disable disposed the settings with these handlers left: [${left.join()}]`);
    } finally {
        SignalTracker.prototype.connect = original;
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitForState('active again', ExtensionState.ACTIVE);
    }
}

// Section 10.1 and section 10.2: the preferences row has its name, the second line "Open", no
// badge and its icon, and the action list offers Open, Set Alias, Set Hotkey and Show Preview.
async function preferencesRow() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'preferences', PREFS_ID);
        await waitForLayout(target, [PREFS_ID]);
        const row = rowFor(target, PREFS_ID);
        const name = childNamed(row, 'kompas-row-name').text;
        assert(name === 'Kompas Preferences', `the name is "${name}"`);
        assert(secondLine(target, PREFS_ID) === 'Open', `the second line is ${secondLine(target, PREFS_ID)}`);
        assert(badgeText(target, PREFS_ID) === null, `the row has the badge ${badgeText(target, PREFS_ID)}`);
        const icon = childNamed(row, 'kompas-row-icon').gicon.get_names();
        assert(icon.includes(PREFS_ICON), `the row icon is [${icon.join(', ')}]`);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, PREFS_ID);
            tapKey(keyboard, Clutter.KEY_Tab);
            await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
            assert(actionsBeforeForget(actionLabels(), PREFS_ID, 'preferences').join(', ') === 'Open, Set Alias…, Set Hotkey…, Show Preview', `the action list shows [${actionLabels().join(', ')}]`);
        });
    });
}

// Section 10.2 and section 6.1: "kompas", "settings" and "preferences" each list the command,
// and for "settings" the apps whose names start with it come first. Many apps match "kompas",
// and the host may add its own for "settings", so the list is at its longest.
async function preferencesQueries() {
    // Six or more apps start with "Kompas" and fill the row of section 5.12, so that query
    // runs without the apps.
    await withAppsOnly([], () => withOpenPopup((target) => searchFor(target, 'kompas', PREFS_ID)));
    for (const query of ['settings', 'preferences']) {
        await withOpenPopup(async (target) => {
            await searchFor(target, query, PREFS_ID);
            if (query !== 'settings') return;
            await waitForLayout(target, [PREFS_ID, SETTINGS_APP_ID]);
            const ids = [...target.resultIds];
            assert(ids.indexOf(SETTINGS_APP_ID) < ids.indexOf(PREFS_ID), `the command lists before ${SETTINGS_APP_ID}: [${ids.join(', ')}]`);
            const first = childNamed(rowFor(target, ids[0]), 'kompas-row-name').text;
            assert(first.startsWith('Settings'), `the first result for "settings" is "${first}": [${ids.join(', ')}]`);
        });
    }
}

// Section 10.2 and section 5.5: Enter closes the popup and then calls OpenExtensionPrefs on
// org.gnome.Shell.Extensions; the window it opens is Kompas's. The check records the popup's
// state at the call and passes the call on.
async function preferencesEnter() {
    await passDisplay(Gio.DBus.session);
    const calls = [];
    const restore = onPrefsCall(() => calls.push(requirePopup().isOpen));
    try {
        await runPreferences();
        await waitFor('the preferences window to map', () => prefsWindows().length > 0, PREFS_LIMIT_MS);
        assert(calls.length === 1 && calls[0] === false, `OpenExtensionPrefs was called with the popup open: [${calls.join(', ')}]`);
        const [window] = prefsWindows();
        await waitFor('the window title', () => (window.get_title() ?? '') !== '');
        assert(window.get_title() === 'Kompas', `the preferences window is titled "${window.get_title()}"`);
    } finally {
        restore();
        await closePrefsWindows();
    }
}

export async function runPreferences() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'preferences', PREFS_ID);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, PREFS_ID);
            tapKey(keyboard, Clutter.KEY_Return);
        });
        await waitFor('the popup to close after Enter', () => !target.isOpen);
    });
}

// Section 10.1: with its window open behind another one, the command brings that window forward.
async function preferencesForward() {
    await passDisplay(Gio.DBus.session);
    const { alpha } = await requireTestWindows();
    try {
        await runPreferences();
        await waitFor('the preferences window to map', () => prefsWindows().length > 0, PREFS_LIMIT_MS);
        const [window] = prefsWindows();
        await waitFor('the window title', () => window.get_title() === 'Kompas');
        // A new window takes the focus after it maps, which would pass for the command's work.
        await waitFor('the preferences window to take the focus', () => global.display.focus_window === window, PREFS_LIMIT_MS);
        await focusWindow(alpha);
        await runPreferences();
        await waitFor('the preferences window to come to the front', () => global.display.focus_window === window);
        assert(prefsWindows().length === 1, `${prefsWindows().length} preferences windows`);
    } finally {
        await closePrefsWindows();
    }
}

export const commandChecks = [
    ['command-row', commandRow],
    ['command-badge-end', commandBadgeEnd],
    ['command-badge-states', commandBadgeStates],
    ['command-after-app', commandAfterApp],
    ['command-enter', commandEnter],
    ['command-follows-state', commandFollowsState],
    ['command-actions', commandActions],
    ['command-empty-state', commandEmptyState],
    ['command-signals', commandSignals],
    ['preferences-row', preferencesRow],
    ['preferences-queries', preferencesQueries],
    ['preferences-enter', preferencesEnter],
    ['preferences-forward', preferencesForward],
];
