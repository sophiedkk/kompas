// Checks for the Take a Screenshot command (docs/architecture.md section 10.18).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    assert,
    findActor,
    idle,
    KOMPAS_UUID,
    kompas,
    popup,
    searchFor,
    selectResult,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
} from './helpers.js';
import { J, pressHotkey, withHotkeys } from './hotkey-checks.js';

const ID = 'command:screenshot';
const QUERY = 'take a screenshot';

const view = () => Main.screenshotUI;
const viewShown = () => view().visible && view().opacity === 255;

function settled(shown) {
    return () => Main.overview.visible === shown && !Main.overview.animationInProgress;
}

// The popup's box on the stage.
function boxRect() {
    const box = findActor('kompas-box');
    const [x, y] = box.get_transformed_position();
    const [width, height] = box.get_transformed_size();
    return [Math.round(x), Math.round(y), Math.round(width), Math.round(height)];
}

// The pixels of `rect` in a picture of the screen.
async function pixels(content, scale, rect) {
    const stream = Gio.MemoryOutputStream.new_resizable();
    const [x, y, width, height] = rect.map((part) => Math.round(part * scale));
    const texture = content.get_texture();
    const pixbuf = await Shell.Screenshot.composite_to_stream(texture, x, y, width, height, scale, null, 0, 0, 1, stream);
    stream.close(null);
    return pixbuf.read_pixel_bytes().toArray().join(',');
}

// The pixels of `rect` on the screen as it is now.
async function onScreen(rect) {
    const [content, scale] = await new Shell.Screenshot().screenshot_stage_to_content();
    return pixels(content, scale, rect);
}

// The pixels of `rect` in the picture the screenshot view took.
function inView(rect) {
    return pixels(view()._stageScreenshot.get_content(), view()._scale, rect);
}

async function closeView() {
    view().close(true);
    await waitFor('the screenshot view to close', () => !view().visible);
    assert(Main.modalCount === 0, `${Main.modalCount} grabs are left`);
}

// Where the popup stands, what it covers there and what the screen shows there without it.
async function popupPlace() {
    let place = null;
    await withOpenPopup(async (target) => {
        await searchFor(target, QUERY, ID);
        await idle();
        const rect = boxRect();
        place = { rect, withPopup: await onScreen(rect) };
    });
    place.without = await onScreen(place.rect);
    assert(place.withPopup !== place.without, 'the pixels cannot tell the popup from the desktop');
    return place;
}

// Opens the popup and runs the command with Enter.
async function runFromPopup(keyboard, target) {
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    await searchFor(target, QUERY, ID);
    await selectResult(keyboard, target, ID);
    tapKey(keyboard, Clutter.KEY_Return);
    await waitFor('the popup to close', () => !target.isOpen);
}

async function checkPicture({ rect, without }) {
    await waitFor('the screenshot view', viewShown);
    assert((await inView(rect)) === without, 'the picture differs from the screen without the popup');
}

// Counts the calls that open the screenshot view while `body` runs.
async function countingOpens(body) {
    const ui = view();
    const calls = { count: 0 };
    ui.open = (...args) => {
        calls.count++;
        return Object.getPrototypeOf(ui).open.apply(ui, args);
    };
    try {
        await body(calls);
    } finally {
        delete ui.open;
        if (ui.visible) await closeView();
    }
}

// NOTE: AnimationsSettings in js/ui/main.js (GNOME Shell 51.2) turns animations off under
// software rendering, as in this harness, unless global.force_animations is set.
async function overAnimatedOverview(body) {
    const forced = global.force_animations;
    global.force_animations = true;
    try {
        await waitFor('animations to be on', () => St.Settings.get().enable_animations);
        Main.overview.show();
        await waitFor('the overview to show', settled(true));
        await body();
    } finally {
        popup()?.close();
        Main.overview.hide();
        await waitFor('the overview to hide', settled(false));
        global.force_animations = forced;
    }
}

// Section 10.18: Enter opens GNOME's screenshot view, and the popup is not in its picture.
async function takeScreenshotFromPopup() {
    const place = await popupPlace();
    await countingOpens(async () => {
        await withKeyboard(async (keyboard) => {
            await runFromPopup(keyboard, popup());
            await checkPicture(place);
        });
    });
}

// Section 10.18: over the overview the view waits until it is hidden, as GNOME's own action.
async function takeScreenshotOverOverview() {
    const place = await popupPlace();
    await countingOpens(async (calls) => {
        await overAnimatedOverview(() =>
            withKeyboard(async (keyboard) => {
                await runFromPopup(keyboard, popup());
                assert(Main.overview.animationInProgress, 'the overview is not hiding, so the check sees no wait');
                assert(calls.count === 0, 'the view opened while the overview was on screen');
                await checkPicture(place);
                assert(!Main.overview.visible, 'the overview is still shown');
            }),
        );
    });
}

// Section 10.18: a popup that opens again during the wait ends it, so the popup is never in a
// picture.
async function takeScreenshotReopened() {
    await countingOpens(async (calls) => {
        await overAnimatedOverview(() =>
            withKeyboard(async (keyboard) => {
                await runFromPopup(keyboard, popup());
                popup().open();
                assert(popup().isOpen && Main.overview.animationInProgress, 'the popup did not open during the wait');
                await waitFor('the overview to hide', settled(false));
                await idle();
                assert(calls.count === 0, 'the view opened with the popup open');
            }),
        );
    });
}

// Section 10.18: disable() ends the wait for the overview.
async function takeScreenshotDisabled() {
    await countingOpens(async (calls) => {
        try {
            await overAnimatedOverview(() =>
                withKeyboard(async (keyboard) => {
                    await runFromPopup(keyboard, popup());
                    assert(Main.overview.animationInProgress, 'the overview is not hiding');
                    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
                    await waitFor('the overview to hide', settled(false));
                    await idle();
                    assert(calls.count === 0, 'the view opened after disable');
                    assert(Main.extensionManager.enableExtension(KOMPAS_UUID), 'enableExtension refused the uuid');
                    await waitFor('Kompas to be active', () => kompas().state === ExtensionState.ACTIVE);
                }),
            );
        } finally {
            if (kompas().state !== ExtensionState.ACTIVE) Main.extensionManager.enableExtension(KOMPAS_UUID);
        }
    });
}

// Section 10.18: a hotkey opens the view too.
async function takeScreenshotHotkey() {
    await countingOpens(async () => {
        await withHotkeys([[1, ID, 'Take a Screenshot', J]], () =>
            withKeyboard(async (keyboard) => {
                pressHotkey(keyboard, J);
                await waitFor('the screenshot view', viewShown);
                assert(!popup().isOpen, 'the hotkey opened the popup');
            }),
        );
    });
}

export const takeScreenshotChecks = [
    ['take-screenshot-popup', takeScreenshotFromPopup],
    ['take-screenshot-overview', takeScreenshotOverOverview],
    ['take-screenshot-reopened', takeScreenshotReopened],
    ['take-screenshot-disabled', takeScreenshotDisabled],
    ['take-screenshot-hotkey', takeScreenshotHotkey],
];
