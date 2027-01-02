// The screenshots that `scripts/test-shell.fish --screenshots <dir>` asks for
// (docs/architecture.md section 13.2).

import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as OsdWindow from 'resource:///org/gnome/shell/ui/osdWindow.js';

import { ANSWER_ID } from './answer-checks.js';
import { CAFFEINE_ID, runCaffeine, withSessionManager } from './caffeine-checks.js';
import { COMMANDS as POWER_COMMANDS, withPower } from './power-checks.js';
import { withMixedResults } from './card-checks.js';
import { linkId } from './quick-link-checks.js';
import { AIRPLANE, BLUETOOTH, run, withRadios } from './radio-helpers.js';
import { scriptId, withApproved, withScriptFolder, writeScript } from './script-checks.js';
import { scriptPrefsPictures } from './script-prefs-checks.js';
import { snippetId, withSnippets } from './snippet-checks.js';
import { WIFI_ICON, WIFI_ID, runWifi, withNetworkManager } from './wifi-checks.js';

import {
    ALPHA_TITLE,
    APP_ID,
    BETA_TITLE,
    HISTORY_PATH,
    KOMPAS_UUID,
    LAUNCH_ID,
    WEB_ID,
    WINDOW_APP_ID,
    assert,
    childNamed,
    findActor,
    findActors,
    hoverUntil,
    kompas,
    movePointer,
    requireTestWindows,
    rowFor,
    searchFor,
    selectResult,
    tapKey,
    setColorScheme,
    setHighContrast,
    settings,
    testWindow,
    waitFor,
    windowCleanup,
    windowResultId,
    withEmptyState,
    withKeyboard,
    withOpenPopup,
    withOsd,
    withPointer,
    withSetting,
    PREFS_LIMIT_MS,
    idle,
} from './helpers.js';
import {
    FAST_PROVIDER,
    MAKE_TERM,
    MANY_IDS,
    MANY_TERM,
    PICTURE_TERM,
    PREVIEW,
    SHELF_TERM,
    SLOW_PROVIDER,
    TALL_IDS,
    TALL_TERM,
    TEXT_TERM,
    providerResultId,
    testProviders,
    withProviderQuery,
} from './fake-providers.js';
import { resultId, writeFixtures } from './preview-checks.js';
import { closeAfterDialog, withStandInKeyboard } from './alias-checks.js';
import { openKeysByShortcut } from './key-checks.js';
import { withPrefsWindow } from './settings-checks.js';
import { writeContent, writePictures } from './preview-content-checks.js';

// scripts/test-shell.fish --screenshots sets this to an absolute folder.
const SCREENSHOT_DIR = GLib.getenv('KOMPAS_TEST_SCREENSHOTS');
const SCREENSHOT_MARGIN = 24;

export function saveScreenshot(actor, name) {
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

// NOTE: st_widget_recompute_style (st-widget.c, tag 51.2) animates a style change, such as
// the selected row's background, only while animations are on.
export async function setAnimations(enabled) {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    settings.set_boolean('enable-animations', enabled);
    await waitFor(`animations to be ${enabled ? 'on' : 'off'}`, () => St.Settings.get().enable_animations === enabled);
}

// Runs `between` while Kompas is disabled, then enables Kompas again.
async function restartKompas(between) {
    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
    try {
        await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
        between();
    } finally {
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitFor('Kompas to become active again', () => kompas().state === ExtensionState.ACTIVE);
    }
}

// Kompas reads its pick history on enable (docs/architecture.md section 8.2), and earlier checks
// pick test apps under "Kompas", which pushes a test window past the last row. The shots show a
// fresh install, so Kompas restarts with the file set aside, and the file comes back afterwards.
async function withEmptyHistory(callback) {
    const file = Gio.File.new_for_path(HISTORY_PATH);
    const aside = Gio.File.new_for_path(`${HISTORY_PATH}.screenshots`);
    const had = file.query_exists(null);
    await restartKompas(() => {
        if (had) file.move(aside, Gio.FileCopyFlags.OVERWRITE, null, null);
    });
    try {
        await callback();
    } finally {
        await restartKompas(() => {
            if (had) aside.move(file, Gio.FileCopyFlags.OVERWRITE, null, null);
        });
    }
}

// Section 13.2: the popup in the dark and the light style, on results of both kinds.
async function screenshots() {
    await requireTestWindows();
    await setAnimations(false);
    try {
        await withEmptyHistory(() => withOpenPopup(async (target) => {
            // "Kompas" lists both test windows and the test apps, with and without a comment.
            // More apps match than the row of icons holds, so the window app may be cut off.
            await searchFor(target, 'Kompas', APP_ID);
            for (const title of [ALPHA_TITLE, BETA_TITLE]) {
                await searchFor(target, 'Kompas', windowResultId(testWindow(title)));
            }
            const box = findActor('kompas-box');
            for (const [scheme, name] of [
                ['default', 'popup-dark'],
                ['prefer-light', 'popup-light'],
            ]) {
                await setColorScheme(scheme);
                await waitFor('the popup to be laid out', () => box.has_allocation());
                await saveScreenshot(box, name);
            }
        }));
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
        await windowCleanup();
    }
}

// Section 5.2: two provider groups, so the shots show how groups stand apart, in the dark,
// light and high-contrast style.
async function groupScreenshots() {
    await setAnimations(false);
    try {
        await withProviderQuery('kompasprobe', async (target) => {
            await searchFor(target, 'kompasprobe', providerResultId(FAST_PROVIDER, 'probe-two'));
            await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
            testProviders.slow.release();
            await searchFor(target, 'kompasprobe', providerResultId(SLOW_PROVIDER, 'slow-one'));
            const box = findActor('kompas-box');
            for (const [scheme, contrast, name] of [
                ['default', false, 'groups-dark'],
                ['prefer-light', false, 'groups-light'],
                ['default', true, 'groups-high-contrast'],
            ]) {
                await setColorScheme(scheme);
                await setHighContrast(contrast);
                await waitFor('the popup to be laid out', () => box.has_allocation());
                await saveScreenshot(box, name);
            }
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 10.1: the command row selected and not selected, in the dark style with the badge On,
// in the light style with the badge Off and in high contrast with both, below the invented app
// that ties with it (section 8.1). The popup opens after the style changed, so its icons are drawn
// in the style the shot shows.
async function commandScreenshots() {
    const commandId = 'command:dark-style';
    const badge = (target) => childNamed(rowFor(target, commandId), 'kompas-row-badge')?.text;
    // Searching selects the first row, the app; a selected command row takes one Down.
    const shoot = (shown, name, selected) =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'dark', commandId);
            if (selected) await withKeyboard((keyboard) => selectResult(keyboard, target, commandId));
            await waitFor(`the badge to show ${shown}`, () => badge(target) === shown);
            const box = findActor('kompas-box');
            await waitFor('the popup to be laid out', () => box.has_allocation());
            await saveScreenshot(box, name);
        });
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            await setColorScheme('prefer-dark');
            await shoot('On', 'command-dark', true);
            await shoot('On', 'command-dark-unselected', false);
            await setColorScheme('prefer-light');
            await shoot('Off', 'command-light', true);
            await shoot('Off', 'command-light-unselected', false);
            await setColorScheme('default');
            await setHighContrast(true);
            await shoot('Off', 'command-high-contrast', true);
            await shoot('Off', 'command-high-contrast-unselected', false);
            await setColorScheme('prefer-dark');
            await shoot('On', 'command-high-contrast-on', true);
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 5.2: the selected app row with its actions button, in the dark, light and high-contrast
// style, then with the pointer on the button.
async function actionsButtonScreenshots() {
    const shoot = (name, hover) =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'Kompas Test', APP_ID);
            const box = findActor('kompas-box');
            const button = childNamed(rowFor(target, APP_ID), 'kompas-row-actions');
            await waitFor('the button to be laid out', () => button.visible && button.has_allocation());
            if (!hover) {
                await saveScreenshot(box, name);
                return;
            }
            await withPointer(async (pointer) => {
                await hoverUntil(pointer, button, 'the button to show hover', () => button.has_style_pseudo_class('hover'));
                await saveScreenshot(box, name);
            });
        });
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            for (const [scheme, contrast, name] of [
                ['default', false, 'actions-dark'],
                ['prefer-light', false, 'actions-light'],
                ['default', true, 'actions-high-contrast'],
            ]) {
                await setColorScheme(scheme);
                await setHighContrast(contrast);
                await shoot(name, false);
                await shoot(`${name}-hover`, true);
            }
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 10.2: the selected preferences row, with its second line and without a badge.
async function preferencesScreenshot() {
    const commandId = 'command:preferences';
    await setAnimations(false);
    try {
        await withEmptyHistory(() =>
            withOpenPopup(async (target) => {
                await searchFor(target, 'preferences', commandId);
                await withKeyboard((keyboard) => selectResult(keyboard, target, commandId));
                const box = findActor('kompas-box');
                await waitFor('the popup to be laid out', () => box.has_allocation());
                await saveScreenshot(box, 'preferences-command');
            }),
        );
    } finally {
        await setAnimations(true);
    }
}

// Section 10.1: the selected caffeine row while it is on, and the OSD that says it turned on.
async function caffeineScreenshots() {
    await setAnimations(false);
    try {
        await withEmptyHistory(() =>
            withSessionManager({}, async () => {
                await withOsd('Caffeine on', 'preferences-desktop-screensaver-symbolic', runCaffeine);
                const osd = Main.layoutManager.uiGroup.get_children().find((actor) => actor instanceof OsdWindow.OsdWindow && actor.visible);
                await waitFor('the OSD to be laid out', () => osd.get_first_child().has_allocation() && osd.opacity === 255);
                await saveScreenshot(osd.get_first_child(), 'caffeine-osd');
                await withOpenPopup(async (target) => {
                    await searchFor(target, 'caffeine', CAFFEINE_ID);
                    await withKeyboard((keyboard) => selectResult(keyboard, target, CAFFEINE_ID));
                    const box = findActor('kompas-box');
                    await waitFor('the popup to be laid out', () => box.has_allocation());
                    await saveScreenshot(box, 'caffeine-command');
                });
            }),
        );
    } finally {
        await setAnimations(true);
    }
}

// Section 10.1: the selected Wi-Fi row on, off and blocked in the dark style, blocked in the light
// style, and the OSD that names the hardware switch.
async function wifiScreenshots() {
    const shoot = (badge, name) =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'wi-fi', WIFI_ID);
            await withKeyboard((keyboard) => selectResult(keyboard, target, WIFI_ID));
            await waitFor(`the badge to show ${badge}`, () => childNamed(rowFor(target, WIFI_ID), 'kompas-row-badge')?.text === badge);
            const box = findActor('kompas-box');
            await waitFor('the popup to be laid out', () => box.has_allocation());
            await saveScreenshot(box, name);
        });
    await setAnimations(false);
    try {
        await withEmptyHistory(() =>
            withNetworkManager({}, async (fake) => {
                await setColorScheme('prefer-dark');
                await shoot('On', 'wifi-on-dark');
                fake.change('WirelessEnabled', false);
                await shoot('Off', 'wifi-off-dark');
                fake.change('WirelessHardwareEnabled', false);
                await shoot('Blocked', 'wifi-blocked-dark');
                await withOsd('Wi-Fi is turned off by a hardware switch', WIFI_ICON, runWifi);
                const osd = Main.layoutManager.uiGroup.get_children().find((actor) => actor instanceof OsdWindow.OsdWindow && actor.visible);
                await waitFor('the OSD to be laid out', () => osd.get_first_child().has_allocation() && osd.opacity === 255);
                await saveScreenshot(osd.get_first_child(), 'wifi-blocked-osd');
                await setColorScheme('prefer-light');
                await shoot('Blocked', 'wifi-blocked-light');
            }),
        );
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 10.1: the selected Bluetooth and airplane mode rows on and off in the dark style,
// airplane mode blocked in the light style, and the OSD of each.
async function radioScreenshots() {
    const shoot = (command, badge, name) =>
        withOpenPopup(async (target) => {
            await searchFor(target, command.query, command.id);
            await withKeyboard((keyboard) => selectResult(keyboard, target, command.id));
            await waitFor(`the badge to show ${badge}`, () => childNamed(rowFor(target, command.id), 'kompas-row-badge')?.text === badge);
            const box = findActor('kompas-box');
            await waitFor('the popup to be laid out', () => box.has_allocation());
            await saveScreenshot(box, name);
        });
    const shootOsd = async (name) => {
        const osd = Main.layoutManager.uiGroup.get_children().find((actor) => actor instanceof OsdWindow.OsdWindow && actor.visible);
        await waitFor('the OSD to be laid out', () => osd.get_first_child().has_allocation() && osd.opacity === 255);
        await saveScreenshot(osd.get_first_child(), name);
    };
    await setAnimations(false);
    try {
        await withEmptyHistory(() =>
            withRadios({ bluez: { adapters: { 0: true } } }, async (radios) => {
                await setColorScheme('prefer-dark');
                await shoot(BLUETOOTH, 'On', 'bluetooth-on-dark');
                radios.bluez.change(0, false);
                await shoot(BLUETOOTH, 'Off', 'bluetooth-off-dark');
                await withOsd('Bluetooth on', BLUETOOTH.icon, () => run(BLUETOOTH));
                await shootOsd('bluetooth-osd');
                await shoot(AIRPLANE, 'Off', 'airplane-off-dark');
                await withOsd('Airplane mode on', AIRPLANE.icon, () => run(AIRPLANE));
                await shootOsd('airplane-osd');
                await shoot(AIRPLANE, 'On', 'airplane-on-dark');
                radios.rfkill.change('HardwareAirplaneMode', true);
                await setColorScheme('prefer-light');
                await shoot(AIRPLANE, 'Blocked', 'airplane-blocked-light');
            }),
        );
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 10.3: the web row below the results, and alone below "No results" for a long query,
// in the dark and the light style.
async function webScreenshots() {
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            for (const [scheme, suffix] of [['default', 'dark'], ['prefer-light', 'light']]) {
                await setColorScheme(scheme);
                await withOpenPopup(async (target) => {
                    const box = findActor('kompas-box');
                    await searchFor(target, 'Kompas Test', APP_ID);
                    await waitFor('the web row to be laid out', () => rowFor(target, WEB_ID).has_allocation());
                    await saveScreenshot(box, `web-results-${suffix}`);
                    target.setQuery('how long does an invented quokka with a very long name sleep in the afternoon & why');
                    const label = findActor('kompas-no-results');
                    await waitFor('the No results label', () => label.visible);
                    await waitFor('the web row to be laid out', () => rowFor(target, WEB_ID).has_allocation());
                    await saveScreenshot(box, `web-alone-${suffix}`);
                });
            }
        });
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 5.2: a list that scrolls, with the scroll bar beside the rows, in the
// dark and the light style.
async function scrollScreenshots() {
    await setAnimations(false);
    try {
        await withSetting(settings(), 'list-rows', new GLib.Variant('u', 4), () =>
            withProviderQuery(TALL_TERM, async (target) => {
                await searchFor(target, TALL_TERM, providerResultId(FAST_PROVIDER, TALL_IDS.at(-1)));
                await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
                testProviders.slow.release();
                await searchFor(target, TALL_TERM, providerResultId(SLOW_PROVIDER, 'slow-one'));
                const box = findActor('kompas-box');
                await waitFor('the list to scroll', () => findActor('kompas-results').vscrollbar_visible && box.has_allocation());
                await saveScreenshot(box, 'scroll-dark');
                await setColorScheme('prefer-light');
                await waitFor('the popup to be laid out', () => box.has_allocation());
                await saveScreenshot(box, 'scroll-light');
            }),
        );
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 10.6: the answer row above its query, in the dark, light and high-contrast style.
async function answerScreenshots() {
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            for (const [scheme, contrast, name] of [
                ['default', false, 'answer-dark'],
                ['prefer-light', false, 'answer-light'],
                ['default', true, 'answer-high-contrast'],
            ]) {
                await setColorScheme(scheme);
                await setHighContrast(contrast);
                await withOpenPopup(async (target) => {
                    await searchFor(target, '15% of 80', ANSWER_ID);
                    await waitFor('the providers to answer', () => !target.searching);
                    const box = findActor('kompas-box');
                    await waitFor('the popup to be laid out', () => rowFor(target, ANSWER_ID).has_allocation() && box.has_allocation());
                    await saveScreenshot(box, name);
                });
            }
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 10.8: each power command row selected, in the dark style, and Restart in the light one.
async function powerScreenshots() {
    const shoot = (command, name) =>
        withOpenPopup(async (target) => {
            await searchFor(target, command.query, command.id);
            await withKeyboard((keyboard) => selectResult(keyboard, target, command.id));
            const box = findActor('kompas-box');
            await waitFor('the popup to be laid out', () => box.has_allocation());
            await saveScreenshot(box, name);
        });
    await setAnimations(false);
    try {
        await withEmptyHistory(() =>
            withPower({}, async () => {
                await setColorScheme('prefer-dark');
                for (const command of POWER_COMMANDS) await shoot(command, `power-${command.id.slice('command:'.length)}-dark`);
                await setColorScheme('prefer-light');
                await shoot(POWER_COMMANDS[3], 'power-restart-light');
            }),
        );
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 10.7: the search through a link, the links behind `!` and a link found by name, in the
// dark and the light style.
async function quickLinkScreenshots() {
    const wikipedia = linkId('https://en.wikipedia.org/w/index.php?search=%s');
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            for (const [scheme, suffix] of [['default', 'dark'], ['prefer-light', 'light']]) {
                await setColorScheme(scheme);
                for (const [query, id, name] of [
                    ['!w lighthouse', 'link-search', 'link-search'],
                    ['!', wikipedia, 'link-list'],
                    ['wikipedia', wikipedia, 'link-name'],
                ]) {
                    await withOpenPopup(async (target) => {
                        await searchFor(target, query, id);
                        const box = findActor('kompas-box');
                        await waitFor('the popup to be laid out', () => rowFor(target, id).has_allocation() && box.has_allocation());
                        await saveScreenshot(box, `${name}-${suffix}`);
                    });
                }
            }
        });
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 5.9: the pane beside the list with a file and its thumbnail, in the dark, light and
// high-contrast style, right to left, and without a thumbnail.
async function previewScreenshots() {
    writeFixtures();
    const shoot = (name, { rtl = false, uri = PREVIEW.thumbed } = {}) =>
        withProviderQuery(PICTURE_TERM, async (target) => {
            const root = findActor('kompas-popup');
            const old = root.get_text_direction();
            try {
                if (rtl) root.set_text_direction(Clutter.TextDirection.RTL);
                await searchFor(target, PICTURE_TERM, resultId(uri));
                await waitFor('every provider to answer', () => !target.searching);
                await withKeyboard(async (keyboard) => {
                    await selectResult(keyboard, target, resultId(uri));
                    tapKey(keyboard, Clutter.KEY_F9);
                    await waitFor('the details', () => childNamed(findActor('kompas-preview'), 'kompas-preview-details').text.includes('kompas-preview'));
                    if (uri === PREVIEW.thumbed) await waitFor('the thumbnail', () => findActors('kompas-preview-image').length === 1);
                    if (uri === PREVIEW.plain) await waitFor('the text', () => childNamed(findActor('kompas-preview'), 'kompas-preview-text').visible);
                });
                const box = findActor('kompas-box');
                await waitFor('the popup to be laid out', () => box.has_allocation() && findActor('kompas-preview').has_allocation());
                await saveScreenshot(box, name);
            } finally {
                root.set_text_direction(old);
            }
        });
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            for (const [scheme, contrast, name] of [
                ['default', false, 'preview-dark'],
                ['prefer-light', false, 'preview-light'],
                ['default', true, 'preview-high-contrast'],
            ]) {
                await setColorScheme(scheme);
                await setHighContrast(contrast);
                await shoot(name);
            }
            await setHighContrast(false);
            await setColorScheme('default');
            await shoot('preview-rtl', { rtl: true });
            await shoot('preview-no-thumbnail-dark', { uri: PREVIEW.plain });
            // A list shorter than the pane, which then scrolls beside it.
            await withSetting(settings(), 'list-rows', new GLib.Variant('u', 4), () => shoot('preview-scroll-dark'));
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 10.9: the snippets behind `;`, one found by name, and the pane with a snippet, in the
// dark and the light style.
async function snippetScreenshots() {
    const entries = [
        ['shot-1', 'Sign-off', 'Kind regards,\nRobin Invented\nInvented Lantern Company'],
        ['shot-2', 'Home address', 'Lantern Row 4\n9999 ZZ Inventedtown'],
        [
            'shot-3',
            'Meeting reply',
            'Hello,\n\nThank you for the invitation. Thursday at ten works for me, and I can stay for about an hour. Could you send the agenda beforehand, so I can prepare the points on the new lantern design?\n\nKind regards,\nRobin',
        ],
    ];
    await setAnimations(false);
    try {
        await withEmptyHistory(() =>
            withSnippets(entries, async () => {
                for (const [scheme, suffix] of [['default', 'dark'], ['prefer-light', 'light']]) {
                    await setColorScheme(scheme);
                    for (const [query, id, name, pane] of [
                        [';', snippetId('shot-1'), 'snippet-list', false],
                        ['sign-o', snippetId('shot-1'), 'snippet-name', false],
                        [';', snippetId('shot-3'), 'snippet-pane', true],
                        [';', snippetId('shot-2'), 'snippet-pane-short', true],
                    ]) {
                        await withOpenPopup(async (target) => {
                            await searchFor(target, query, id);
                            const box = findActor('kompas-box');
                            if (pane) {
                                await withKeyboard(async (keyboard) => {
                                    await selectResult(keyboard, target, id);
                                    tapKey(keyboard, Clutter.KEY_F9);
                                    await waitFor('the pane', () => findActor('kompas-preview').visible);
                                });
                                await waitFor('the pane to be laid out', () => findActor('kompas-preview').has_allocation());
                            }
                            await waitFor('the popup to be laid out', () => rowFor(target, id).has_allocation() && box.has_allocation());
                            await saveScreenshot(box, `${name}-${suffix}`);
                        });
                    }
                }
            }),
        );
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 5.13: the pane with a text file, a folder, a new thumbnail and an app's windows. The
// thumbnail comes from the system's own thumbnailer, so this needs one for PNG files.
async function previewContentScreenshots() {
    writeContent();
    writePictures();
    // Larger than a thumbnail, so the thumbnailer scales it down.
    const [large] = GLib.filename_from_uri(PREVIEW.madeA);
    const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, 800, 500);
    pixbuf.fill(0x26a269ff);
    pixbuf.savev(large, 'png', [], []);
    await requireTestWindows();
    const shoot = (name, term, id, ready) =>
        withOpenPopup(async (target) => {
            await searchFor(target, term, id);
            await waitFor('every provider to answer', () => !target.searching);
            await withKeyboard(async (keyboard) => {
                await selectResult(keyboard, target, id);
                tapKey(keyboard, Clutter.KEY_F9);
                const pane = () => findActor('kompas-preview');
                await waitFor(`the pane of ${name}`, () => pane().visible && ready(pane()), 20000);
                await waitFor('the popup to be laid out', () => findActor('kompas-box').has_allocation() && pane().has_allocation());
                await saveScreenshot(findActor('kompas-box'), name);
            });
        });
    const shown = (part) => (pane) => childNamed(pane, part).visible;
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            await shoot('preview-text', TEXT_TERM, resultId(PREVIEW.notes), shown('kompas-preview-text'));
            await shoot('preview-folder', SHELF_TERM, resultId(PREVIEW.shelf), shown('kompas-preview-contents'));
            await shoot('preview-windows', 'Kompas Window App', WINDOW_APP_ID, shown('kompas-preview-contents'));
            await shoot('preview-new-thumbnail', MAKE_TERM, resultId(PREVIEW.madeA), () => findActors('kompas-preview-image').length === 1);
        });
    } finally {
        await setAnimations(true);
        await windowCleanup();
    }
}

// Section 5.12: the row of icons above the cards with an alias badge, selected, hovered, right to
// left and beside the pane, and the favourites on two lines, narrow and with Large Text.
async function tileScreenshots() {
    const shoot = async (name) => {
        const box = findActor('kompas-box');
        await waitFor('the popup to be laid out', () => box.has_allocation() && findActors('kompas-row').every((row) => row.has_allocation()));
        await saveScreenshot(box, name);
    };
    const mixed = (body) =>
        withSetting(settings(), 'aliases', new GLib.Variant('a(sss)', [['kompas', APP_ID, 'Kompas Test App']]), () => withMixedResults(body));
    const styles = [
        ['default', false, 'dark'],
        ['prefer-light', false, 'light'],
        ['default', true, 'high-contrast'],
    ];
    const shell = new Gio.Settings({ schema_id: 'org.gnome.shell' });
    const favourites = new GLib.Variant('as', [APP_ID, LAUNCH_ID, 'kompas-dark-app.desktop', 'kompas-settings-app.desktop', WINDOW_APP_ID, 'local.kompas.PasteEntry.desktop', 'local.kompas.PasteTerminal.desktop']);
    const wrapped = (name) => withOpenPopup(() => shoot(name));
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            for (const [scheme, contrast, style] of styles) {
                await setColorScheme(scheme);
                await setHighContrast(contrast);
                await mixed(async (target) => {
                    await shoot(`tiles-alias-${style}`);
                    await withKeyboard(async (keyboard) => {
                        await selectResult(keyboard, target, target.resultIds[1]);
                        await shoot(`tiles-second-${style}`);
                    });
                    await withPointer(async (pointer) => {
                        const tile = rowFor(target, target.resultIds[2]);
                        const button = childNamed(tile, 'kompas-row-actions');
                        await hoverUntil(pointer, tile, 'the button to be laid out', () => button.visible && button.has_allocation());
                        await hoverUntil(pointer, button, 'the button to show hover', () => button.has_style_pseudo_class('hover'));
                        await shoot(`tiles-hover-${style}`);
                    });
                });
                await withSetting(shell, 'favorite-apps', favourites, () => withEmptyState('favourites', () => wrapped(`tiles-favourites-${style}`)));
            }
            await setHighContrast(false);
            await setColorScheme('default');
            await mixed(async () => {
                const root = findActor('kompas-popup');
                const old = root.get_text_direction();
                try {
                    root.set_text_direction(Clutter.TextDirection.RTL);
                    await shoot('tiles-rtl');
                } finally {
                    root.set_text_direction(old);
                }
                await withKeyboard(async (keyboard) => {
                    tapKey(keyboard, Clutter.KEY_F9);
                    await waitFor('the pane', () => findActor('kompas-preview').visible);
                    await shoot('tiles-pane');
                    tapKey(keyboard, Clutter.KEY_F9);
                });
            });
            await withSetting(settings(), 'popup-width', new GLib.Variant('u', 30), () => mixed(() => shoot('tiles-narrow')));
            await withSetting(shell, 'favorite-apps', favourites, () =>
                withEmptyState('favourites', async () => {
                    await withSetting(settings(), 'popup-width', new GLib.Variant('u', 30), () => wrapped('tiles-favourites-narrow'));
                    const iface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
                    await withSetting(iface, 'text-scaling-factor', new GLib.Variant('d', 1.5), () => wrapped('tiles-favourites-large-text'));
                }),
            );
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 5.10, with sections 5.9 and 5.11: narrow headings in each style and right to left, a narrow heading under
// the pointer, Large Text, and the pane with an app, with no result and with none selected.
async function layoutScreenshots() {
    const shoot = async (name) => {
        const box = findActor('kompas-box');
        await waitFor('the popup to be laid out', () => box.has_allocation() && findActors('kompas-row').every((row) => row.has_allocation()));
        // St loads an icon on a later frame, and an arrow shows first in one of these shots.
        await waitFor('the arrows to load', () => findActors('kompas-group-arrow').every((arrow) => arrow.get_n_children() > 0));
        await saveScreenshot(box, name);
    };
    const provider = (body) =>
        withProviderQuery(MANY_TERM, async (target) => {
            await searchFor(target, MANY_TERM, providerResultId(FAST_PROVIDER, MANY_IDS[0]));
            await waitFor('the providers to answer', () => !target.searching);
            await body(target);
        });
    const narrow = (body) => withSetting(settings(), 'popup-width', new GLib.Variant('u', 30), body);
    const direction = async (rtl, body) => {
        const root = findActor('kompas-popup');
        const old = root.get_text_direction();
        root.set_text_direction(rtl ? Clutter.TextDirection.RTL : old);
        try {
            await body();
        } finally {
            root.set_text_direction(old);
        }
    };
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            for (const [scheme, contrast, style] of [
                ['default', false, 'dark'],
                ['prefer-light', false, 'light'],
                ['default', true, 'high-contrast'],
            ]) {
                await setColorScheme(scheme);
                await setHighContrast(contrast);
                await narrow(() =>
                    provider(async () => {
                        const heading = findActor('kompas-group-header');
                        await withPointer(async (pointer) => {
                            await hoverUntil(pointer, heading, 'the heading to show hover', () => heading.has_style_pseudo_class('hover'));
                            await shoot(`narrow-heading-${style}`);
                            // Else a queued motion selects the web row of the next popup.
                            await movePointer(pointer, 1, 1);
                        });
                    }),
                );
            }
            await setHighContrast(false);
            await setColorScheme('default');
            await direction(true, async () => {
                await provider(() => shoot('heading-rtl'));
                await narrow(() => provider(() => shoot('narrow-heading-rtl')));
                await withMixedResults(() => shoot('mixed-rtl'));
            });
            const iface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
            await withSetting(iface, 'text-scaling-factor', new GLib.Variant('d', 1.5), async () => {
                await provider(() => shoot('heading-large-text'));
                await withMixedResults(() => shoot('mixed-large-text'));
            });
            for (const [scheme, style] of [['default', 'dark'], ['prefer-light', 'light']]) {
                await setColorScheme(scheme);
                await withOpenPopup(async (target) => {
                    await searchFor(target, 'Kompas Test', APP_ID);
                    await withKeyboard(async (keyboard) => {
                        tapKey(keyboard, Clutter.KEY_F9);
                        await waitFor('the pane', () => findActor('kompas-preview').visible && findActor('kompas-preview').has_allocation());
                        await shoot(`pane-app-${style}`);
                        target.setQuery('how long does an invented quokka sleep');
                        await waitFor('the pane to leave', () => !findActor('kompas-preview').visible && !target.searching);
                        await shoot(`pane-no-results-${style}`);
                        tapKey(keyboard, Clutter.KEY_Down);
                        await waitFor('the web row', () => findActors('kompas-row').some((row) => row.has_style_pseudo_class('selected')) && !findActor('kompas-preview').visible);
                        await shoot(`pane-web-row-${style}`);
                    });
                });
            }
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Only a run with --screenshots takes them.
// Section 5.10: the cards of a mixed list in each style, right to left, narrow and with the pane
// open, and the Windows card and the lists behind `!` and `;`.
async function cardScreenshots() {
    const shoot = async (name) => {
        const box = findActor('kompas-box');
        await waitFor('the popup to be laid out', () => box.has_allocation() && findActors('kompas-row').every((row) => row.has_allocation()));
        await saveScreenshot(box, name);
    };
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            for (const [scheme, contrast, name] of [
                ['default', false, 'cards-dark'],
                ['prefer-light', false, 'cards-light'],
                ['default', true, 'cards-high-contrast'],
            ]) {
                await setColorScheme(scheme);
                await setHighContrast(contrast);
                await withMixedResults(() => shoot(name));
            }
            await setHighContrast(false);
            await setColorScheme('default');
            await withMixedResults(async () => {
                const root = findActor('kompas-popup');
                const old = root.get_text_direction();
                try {
                    root.set_text_direction(Clutter.TextDirection.RTL);
                    await shoot('cards-rtl');
                } finally {
                    root.set_text_direction(old);
                }
                await withKeyboard(async (keyboard) => {
                    tapKey(keyboard, Clutter.KEY_F9);
                    await waitFor('the pane', () => findActors('kompas-preview').length === 1 && findActor('kompas-preview').visible);
                });
                await shoot('cards-preview');
                await withKeyboard(async (keyboard) => tapKey(keyboard, Clutter.KEY_F9));
            });
            await withSetting(settings(), 'popup-width', new GLib.Variant('u', 30), () => withMixedResults(() => shoot('cards-narrow')));
            await withMixedResults(async (target, windows) => {
                await searchFor(target, 'Kompas Window', windows[0]);
                await shoot('cards-windows');
                for (const [query, prefix, name] of [
                    ['!', 'link:', 'cards-links'],
                    [';', 'snippet:', 'cards-snippets'],
                ]) {
                    target.setQuery(query);
                    await waitFor(`${query} results`, () => target.resultIds.some((id) => id.startsWith(prefix)));
                    await shoot(name);
                }
            });
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 5.11: a heading with its count, and with the pointer on it, in the dark, light and
// high-contrast style.
async function headingScreenshots() {
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            for (const [scheme, contrast, style] of [
                ['default', false, 'dark'],
                ['prefer-light', false, 'light'],
                ['default', true, 'high-contrast'],
            ]) {
                await setColorScheme(scheme);
                await setHighContrast(contrast);
                await withProviderQuery(MANY_TERM, async (target) => {
                    await searchFor(target, MANY_TERM, providerResultId(FAST_PROVIDER, MANY_IDS[0]));
                    await waitFor('the providers to answer', () => !target.searching);
                    const box = findActor('kompas-box');
                    const heading = findActor('kompas-group-header');
                    await waitFor('the popup to be laid out', () => box.has_allocation() && heading.has_allocation());
                    await saveScreenshot(box, `heading-count-${style}`);
                    await withPointer(async (pointer) => {
                        await hoverUntil(pointer, heading, 'the heading to show hover', () => heading.has_style_pseudo_class('hover'));
                        await saveScreenshot(box, `heading-hover-${style}`);
                    });
                });
            }
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 7.4: the action list with its keys, in the dark, light and high-contrast
// style and right to left.
async function actionKeyScreenshots() {
    await setAnimations(false);
    try {
        await withEmptyHistory(async () => {
            for (const [scheme, contrast, rtl, name] of [
                ['default', false, false, 'keys-actions-dark'],
                ['prefer-light', false, false, 'keys-actions-light'],
                ['default', true, false, 'keys-actions-high-contrast'],
                ['default', false, true, 'keys-actions-rtl'],
            ]) {
                await setColorScheme(scheme);
                await setHighContrast(contrast);
                const root = findActor('kompas-popup');
                const old = root.get_text_direction();
                try {
                    if (rtl) root.set_text_direction(Clutter.TextDirection.RTL);
                    await withOpenPopup(async (target) => {
                        await searchFor(target, 'Kompas Test', APP_ID);
                        await withKeyboard(async (keyboard) => {
                            await selectResult(keyboard, target, APP_ID);
                            tapKey(keyboard, Clutter.KEY_Tab);
                            await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
                        });
                        const box = findActor('kompas-box');
                        await waitFor('the rows to be laid out', () => box.has_allocation() && findActors('kompas-action-row').every((row) => row.has_allocation()));
                        await saveScreenshot(box, name);
                    });
                } finally {
                    root.set_text_direction(old);
                }
            }
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// The window's pixels, once two shots in a row agree and differ from `before`.
async function settledShot(window, name, before) {
    const path = GLib.build_filenamev([SCREENSHOT_DIR, `${name}.png`]);
    let last = '';
    const deadline = GLib.get_monotonic_time() + PREFS_LIMIT_MS * 1000;
    // A window has no size until its client drew it, and a screenshot of nothing crashes the shell.
    await waitFor('the window to have a size', () => window.get_compositor_private().mapped && Math.min(...window.get_compositor_private().get_transformed_size()) > 1, PREFS_LIMIT_MS);
    while (GLib.get_monotonic_time() < deadline) {
        await idle();
        await saveScreenshot(window.get_compositor_private(), name);
        const bytes = GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, GLib.file_get_contents(path)[1]);
        if (bytes === last && bytes !== before) return bytes;
        last = bytes;
    }
    throw new Error(`the window did not change for ${name}`);
}

// Section 9.3: the dialog of the popup's keys over the preferences window, opened by Ctrl+?.
async function keyDialogScreenshots() {
    await setAnimations(false);
    try {
        for (const [scheme, contrast, name] of [
            ['prefer-light', false, 'keys-dialog-light'],
            ['prefer-dark', false, 'keys-dialog-dark'],
            ['prefer-dark', true, 'keys-dialog-high-contrast'],
        ]) {
            await setColorScheme(scheme);
            await setHighContrast(contrast);
            await withStandInKeyboard((keyboard) =>
                withPrefsWindow(async (window) => {
                    const before = await settledShot(window, name, '');
                    await openKeysByShortcut(keyboard, scheme === 'prefer-light');
                    await settledShot(window, name, before);
                    await closeAfterDialog();
                }),
            );
        }
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 10.13, with section 5.10: the Scripts card after Snippets, with approved scripts and one that
// needs approval, in the dark, light and high contrast styles.
async function scriptScreenshots() {
    const contents = (title, description) => `#!/bin/sh\n# kompas.title: ${title}\n# kompas.description: ${description}\n`;
    const shopping = contents('Shopping list', 'Adds a line to the list');
    const backup = contents('Back up notes', 'Copies the notes folder');
    await setAnimations(false);
    try {
        await withEmptyHistory(() =>
            withSnippets([['shot-s', 'Shopping reply', 'I will bring the lanterns.']], () =>
                withScriptFolder(() =>
                    withApproved({ 'shopping-add.sh': shopping, 'shop-backup.sh': backup }, async () => {
                        writeScript('shopping-add.sh', shopping);
                        writeScript('shop-backup.sh', backup);
                        writeScript('shop-new.sh');
                        for (const [scheme, contrast, suffix] of [
                            ['default', false, 'dark'],
                            ['prefer-light', false, 'light'],
                            ['default', true, 'high-contrast'],
                        ]) {
                            await setColorScheme(scheme);
                            await setHighContrast(contrast);
                            await withOpenPopup(async (target) => {
                                await searchFor(target, 'shop', scriptId('shop-new.sh'));
                                const box = findActor('kompas-box');
                                await waitFor('the popup to be laid out', () => rowFor(target, scriptId('shop-new.sh')).has_allocation() && box.has_allocation());
                                await saveScreenshot(box, `scripts-${suffix}`);
                            });
                        }
                    }),
                ),
            ),
        );
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
        await setAnimations(true);
    }
}

// Section 10.14: the Scripts group of the preferences and its approval dialog.
async function scriptPrefsScreenshots() {
    await scriptPrefsPictures(saveScreenshot);
}

export const screenshotChecks = SCREENSHOT_DIR
    ? [
          ['screenshots', screenshots],
          ['card-screenshots', cardScreenshots],
          ['tile-screenshots', tileScreenshots],
          ['group-screenshots', groupScreenshots],
          ['scroll-screenshots', scrollScreenshots],
          ['command-screenshots', commandScreenshots],
          ['actions-button-screenshots', actionsButtonScreenshots],
          ['preferences-screenshot', preferencesScreenshot],
          ['caffeine-screenshots', caffeineScreenshots],
          ['wifi-screenshots', wifiScreenshots],
          ['radio-screenshots', radioScreenshots],
          ['web-screenshots', webScreenshots],
          ['answer-screenshots', answerScreenshots],
          ['power-screenshots', powerScreenshots],
          ['quick-link-screenshots', quickLinkScreenshots],
          ['preview-screenshots', previewScreenshots],
          ['snippet-screenshots', snippetScreenshots],
          ['script-screenshots', scriptScreenshots],
          ['script-prefs-screenshots', scriptPrefsScreenshots],
          ['preview-content-screenshots', previewContentScreenshots],
          ['heading-screenshots', headingScreenshots],
          ['layout-screenshots', layoutScreenshots],
          ['action-key-screenshots', actionKeyScreenshots],
          ['key-dialog-screenshots', keyDialogScreenshots],
      ]
    : [];
