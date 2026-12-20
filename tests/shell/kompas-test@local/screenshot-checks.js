// The screenshots that `scripts/test-shell.fish --screenshots <dir>` asks for
// (docs/architecture.md section 13.2).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {
    ALPHA_TITLE,
    APP_ID,
    BETA_TITLE,
    findActor,
    requireTestWindows,
    searchFor,
    testWindow,
    waitFor,
    windowCleanup,
    windowResultId,
    withOpenPopup,
} from './helpers.js';

// scripts/test-shell.fish --screenshots sets this to an absolute folder.
const SCREENSHOT_DIR = GLib.getenv('KOMPAS_TEST_SCREENSHOTS');
const SCREENSHOT_MARGIN = 24;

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

// Section 13.2: the popup in the dark and the light style, on results of both kinds.
async function screenshots() {
    await requireTestWindows();
    await setAnimations(false);
    try {
        await withOpenPopup(async (target) => {
            // "Kompas" lists both test windows and the test apps, with and without a comment.
            // More apps match than max-results lists, so the window app itself may be cut off.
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
        });
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
        await windowCleanup();
    }
}

// Only a run with --screenshots takes them.
export const screenshotChecks = SCREENSHOT_DIR ? [['screenshots', screenshots]] : [];
