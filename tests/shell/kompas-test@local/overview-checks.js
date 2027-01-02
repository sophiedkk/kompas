// Checks for the popup while the overview animates (docs/architecture.md section 5.5).

import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    assert,
    findActor,
    popup,
    pressShortcut,
    requireTestWindows,
    say,
    tapKey,
    waitFor,
    windowCleanup,
    withKeyboard,
} from './helpers.js';
import { compose, withStandIn } from './input-method-checks.js';

function settled(shown) {
    return () => Main.overview.visible === shown && !Main.overview.animationInProgress;
}

// NOTE: AnimationsSettings in js/ui/main.js (GNOME Shell 51.2) turns animations off under
// software rendering, as in this harness, unless global.force_animations is set.
async function withAnimatedOverview(body) {
    const forced = global.force_animations;
    global.force_animations = true;
    // Each move of the key focus, for the log of a run.
    const id = global.stage.connect('notify::key-focus', () => {
        const focus = global.stage.key_focus;
        say(`NOTE key focus: ${focus?.constructor.name ?? null}, popup open: ${popup().isOpen}`);
    });
    try {
        await waitFor('animations to be on', () => St.Settings.get().enable_animations);
        await requireTestWindows();
        await body();
    } finally {
        global.stage.disconnect(id);
        popup().close();
        Main.overview.hide();
        await waitFor('the overview to hide', settled(false));
        global.force_animations = forced;
        await windowCleanup();
    }
}

// Presses the shortcut while the overview animates and types one letter before its last frame
// and one after it. Both must reach the popup's entry.
async function typeThroughAnimation(keyboard) {
    const target = popup();
    pressShortcut(keyboard);
    await waitFor('the popup to open', () => target.isOpen);
    assert(Main.overview.animationInProgress, 'the popup opened after the animation, so the check saw nothing');
    tapKey(keyboard, Clutter.KEY_k);
    const entry = findActor('kompas-entry');
    await waitFor('the first letter', () => entry.text === 'k');
    await waitFor('the animation to end', () => !Main.overview.animationInProgress);
    assert(target.isOpen, 'the popup closed when the animation ended');
    assert(global.stage.key_focus === entry.clutter_text, `the entry lost the key focus to ${global.stage.key_focus}`);
    tapKey(keyboard, Clutter.KEY_o);
    await waitFor('the second letter', () => entry.text === 'ko');
}

// Section 5.5: the overview takes the key focus on the last frame of its closing animation.
async function openWhileOverviewHides() {
    await withAnimatedOverview(async () => {
        Main.overview.show();
        await waitFor('the overview to show', settled(true));
        Main.overview.hide();
        await withKeyboard(async (keyboard) => {
            await typeThroughAnimation(keyboard);
            popup().close();
            assert(Main.modalCount === 0, `${Main.modalCount} grabs are left`);
            await waitFor('the window to have the keys again', () => global.stage.key_focus === null);
        });
    });
}

// Section 5.5: it does the same on the last frame of its opening animation, and stays usable
// from the keyboard once the popup closes.
async function openWhileOverviewShows() {
    await withAnimatedOverview(async () => {
        Main.overview.show();
        await withKeyboard(async (keyboard) => {
            await typeThroughAnimation(keyboard);
            popup().close();
            assert(Main.modalCount === 1, `${Main.modalCount} grabs, expected the overview's`);
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('Escape to hide the overview', settled(false));
        });
    });
}

// Section 5.5, and section 5.14: taking the focus back also works while a word is composed.
async function composeWhileOverviewShows() {
    await withStandIn((inputMethod) =>
        withAnimatedOverview(async () => {
            const target = popup();
            Main.overview.show();
            await withKeyboard(async (keyboard) => {
                pressShortcut(keyboard);
                await waitFor('the popup to open', () => target.isOpen);
                await compose(inputMethod, 'に');
                assert(Main.overview.animationInProgress, 'the animation ended first, so the check saw nothing');
                await waitFor('the animation to end', () => !Main.overview.animationInProgress);
                assert(target.isOpen, 'the popup closed when the animation ended');
                const text = findActor('kompas-entry').clutter_text;
                assert(global.stage.key_focus === text, `the focus is on ${global.stage.key_focus}`);
                inputMethod.keeps = () => false;
                const before = text.text;
                tapKey(keyboard, Clutter.KEY_o);
                await waitFor('the entry to take the letter', () => text.text === `${before}o`);
            });
        }),
    );
}

export const overviewChecks = [
    ['open-while-overview-hides', openWhileOverviewHides],
    ['open-while-overview-shows', openWhileOverviewShows],
    ['compose-while-overview-shows', composeWhileOverviewShows],
];
