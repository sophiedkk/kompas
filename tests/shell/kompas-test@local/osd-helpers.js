// The shell's OSD windows, for checks (docs/architecture.md section 13.2).

import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as OsdWindow from 'resource:///org/gnome/shell/ui/osdWindow.js';

import { assert, waitFor, walkActors } from './helpers.js';

// Section 7.2: the OSD of a paste-back fallback. The harness runs with LANG=C.UTF-8.
const COPIED_LABEL = 'Copied to clipboard';

const COPIED_ICON = 'edit-copy-symbolic';

// The OSD windows on screen, each as its label text (null without one) and icon names. It
// only reads the actors OsdWindow in js/ui/osdWindow.js (tag 51.2) adds to the UI group.
function shownOsds() {
    return Main.layoutManager.uiGroup
        .get_children()
        .filter((actor) => actor instanceof OsdWindow.OsdWindow && actor.visible)
        .map((osd) => {
            const [label] = walkActors((actor) => actor instanceof St.Label && actor.visible, osd);
            const [icon] = walkActors((actor) => actor instanceof St.Icon, osd);
            return { label: label?.text ?? null, icons: icon?.gicon?.get_names?.() ?? [] };
        });
}

// An OSD of an earlier check hides within 1.6 s (HIDE_TIMEOUT and FADE_TIME in osdWindow.js).
function noOsdShows() {
    return waitFor('earlier OSD windows to hide', () => shownOsds().length === 0);
}

// Runs `body`, which ends once Kompas decided on its message, and fails when an OSD shows.
export async function withoutOsd(body) {
    await noOsdShows();
    await body();
    const shown = shownOsds();
    assert(shown.length === 0, `an OSD shows ${JSON.stringify(shown)}`);
}

// Runs `body` and waits for the one OSD with `label`, which shows `icon`. It returns what the
// OSD says (section 10.1).
export async function withOsd(label, icon, body) {
    await noOsdShows();
    await body();
    await waitFor(`the "${label}" OSD`, () => shownOsds().some((osd) => osd.label === label));
    const shown = shownOsds();
    assert(shown.length === 1, `${shown.length} OSD windows show ${JSON.stringify(shown)}`);
    assert(shown[0].icons.includes(icon), `the OSD shows the icons ${JSON.stringify(shown[0].icons)}`);
    return shown[0].label;
}

// Runs `body` and waits for the one OSD of a paste-back fallback, which never names `text`.
export async function withCopiedMessage(text, body) {
    const label = await withOsd(COPIED_LABEL, COPIED_ICON, body);
    assert(!label.includes(text), 'the OSD shows the copied text');
}
