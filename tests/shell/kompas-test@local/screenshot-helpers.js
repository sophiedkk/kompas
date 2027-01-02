// Screenshots of the stage, for checks (docs/architecture.md section 13.2).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import { waitFor } from './helpers.js';

// scripts/test-shell.fish --screenshots sets this to an absolute folder.
export const SCREENSHOT_DIR = GLib.getenv('KOMPAS_TEST_SCREENSHOTS');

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
