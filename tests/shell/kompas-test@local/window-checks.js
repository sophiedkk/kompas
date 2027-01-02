// Checks for window results (docs/architecture.md sections 6.2 and 7.1), with the two windows
// of tests/shell/kompas-test-window.js.

import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    APP_ID,
    accessibleParts,
    BETA_TITLE,
    CLIENT_LIMIT_MS,
    WINDOW_APP_ID,
    assert,
    click,
    ctrlEnter,
    firstRow,
    listed,
    logLines,
    moveToCentre,
    rowFor,
    rowParts,
    childNamed,
    findActors,
    searchFor,
    selectedRow,
    tapKey,
    waitFor,
    waitForLayout,
    withKeyboard,
    withOpenPopup,
    withPointer,
} from './helpers.js';
import {
    closeExtraWindows,
    focusWindow,
    requireTestWindows,
    testWindow,
    windowAppWindows,
    windowCleanup,
    windowResultId,
} from './window-helpers.js';

// Section 6.2: part of a window title finds the window.
async function windowSearch() {
    const { beta } = await requireTestWindows();
    await withOpenPopup((target) => searchFor(target, 'window bet', windowResultId(beta)));
}

// Section 6.2: the app is "Kompas Window App"; neither window title contains "window app".
async function windowByAppName() {
    const { alpha, beta } = await requireTestWindows();
    await withOpenPopup(async (target) => {
        await searchFor(target, 'window app', windowResultId(alpha));
        await searchFor(target, 'window app', windowResultId(beta));
    });
}

// Section 5.10: no row has a column for its kind, a window row and an app row put their text the
// same distance after the icon, and each has the right description.
async function rowLayout() {
    const { alpha } = await requireTestWindows();
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Window', windowResultId(alpha));
        await searchFor(target, 'Kompas Window', WINDOW_APP_ID);
        await waitForLayout(target, [windowResultId(alpha), WINDOW_APP_ID]);
        assert(findActors('kompas-row-kind').length === 0, 'a row has a kind column');
        const window = rowParts(target, windowResultId(alpha));
        const app = rowParts(target, WINDOW_APP_ID);
        assert(window.textX - window.iconX > 0, `text starts ${window.textX - window.iconX} px after the icon of a window`);
        // Section 5.12: an app's name stands below its icon.
        const tile = rowFor(target, WINDOW_APP_ID);
        const [icon, name] = ['kompas-row-icon', 'kompas-row-name'].map((part) => childNamed(tile, part).get_transformed_extents());
        assert(name.get_y() >= icon.get_y() + icon.get_height(), `the name at y ${name.get_y()} is not below the icon`);
        assert(window.description === 'Kompas Window App', `window row description: ${window.description}`);
        // The window app's desktop file has no Comment, so its row has a name alone.
        assert(app.description === null, `app row without a comment has a description: ${app.description}`);

        await searchFor(target, 'Kompas Test App', APP_ID);
        const described = rowParts(target, APP_ID);
        const comment = 'Invented application for the headless shell test';
        assert(described.description === comment, `app row description: ${described.description}`);
    });
}

// Section 5.2: a row is labelled by its name and described by its description, as the overview's
// list results are. Section 5.12: a tile's description is its accessible object's.
async function rowAccessibleNames() {
    const { alpha } = await requireTestWindows();
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Window', windowResultId(alpha));
        await searchFor(target, 'Kompas Window', WINDOW_APP_ID);
        const window = accessibleParts(rowFor(target, windowResultId(alpha)));
        assert(window.labelActor === alpha.get_title(), `window row label_actor: ${window.labelActor}`);
        assert(window.labelledBy === alpha.get_title(), `window row labelled by [${window.labelledBy}]`);
        assert(window.describedBy === 'Kompas Window App', `window row described by [${window.describedBy}]`);
        const oneLine = accessibleParts(rowFor(target, WINDOW_APP_ID));
        assert(oneLine.labelledBy === 'Kompas Window App', `one-line row labelled by [${oneLine.labelledBy}]`);
        assert(oneLine.describedBy === '', `one-line row described by [${oneLine.describedBy}]`);

        await searchFor(target, 'Kompas Test App', APP_ID);
        const app = accessibleParts(rowFor(target, APP_ID));
        assert(app.labelActor === 'Kompas Test App', `app row label_actor: ${app.labelActor}`);
        assert(app.labelledBy === 'Kompas Test App', `app row labelled by [${app.labelledBy}]`);
        const comment = 'Invented application for the headless shell test';
        assert(app.describedBy === '' && app.description === comment, `app tile described by [${app.describedBy}], ${app.description}`);
    });
}

// Section 5.10: the matching windows of an app stand in the Windows card, below the apps.
async function windowsCardBelowApps() {
    const { alpha, beta } = await requireTestWindows();
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Window', WINDOW_APP_ID);
        const ids = [...target.resultIds];
        const windows = [windowResultId(alpha), windowResultId(beta)];
        assert(windows.every((id) => ids.indexOf(id) > ids.indexOf(WINDOW_APP_ID)), `a window is above ${WINDOW_APP_ID}: [${ids.join(', ')}]`);
        const card = rowFor(target, windows[0]).get_parent().get_parent();
        assert(windows.every((id) => card.contains(rowFor(target, id))), 'the windows are not in one card');
        assert(!card.contains(rowFor(target, WINDOW_APP_ID)), 'the app row is in the card of the windows');
        assert(childNamed(card, 'kompas-group-name').text === 'Windows', `the heading reads ${childNamed(card, 'kompas-group-name').text}`);
    });
}

// Opens the popup over Alpha, lists Beta first and hands a keyboard to `body`.
async function overAlphaWithBetaFirst(body) {
    const { alpha, beta } = await requireTestWindows();
    await focusWindow(alpha);
    await withOpenPopup(async (target) => {
        await withKeyboard(async (keyboard) => {
            await searchFor(target, 'Window Beta', windowResultId(beta));
            assert(target.resultIds[0] === windowResultId(beta), listed(target));
            await body(target, keyboard, beta);
        });
    });
}

// Section 6.2: Enter on a window row gives that window the focus.
async function windowEnter() {
    await overAlphaWithBetaFirst(async (target, keyboard, beta) => {
        tapKey(keyboard, Clutter.KEY_Return);
        await waitFor('Enter to close the popup', () => !target.isOpen);
        await waitFor('the Beta window to have focus', () => global.display.focus_window === beta);
    });
}

// Section 7.1: Ctrl+Enter on a window row switches to it and opens no window.
async function ctrlEnterWindow() {
    await requireTestWindows();
    const before = windowAppWindows().length;
    await overAlphaWithBetaFirst(async (target, keyboard, beta) => {
        ctrlEnter(keyboard);
        await waitFor('Ctrl+Enter to close the popup', () => !target.isOpen);
        await waitFor('the Beta window to have focus', () => global.display.focus_window === beta);
        assert(windowAppWindows().length === before, 'Ctrl+Enter on a window result opened a window');
    });
}

// Section 7.1: Ctrl+Enter on a running app opens another window of it.
async function ctrlEnterNewWindow() {
    const windows = await requireTestWindows();
    const before = windowAppWindows();
    try {
        await withOpenPopup(async (target) => {
            await withKeyboard(async (keyboard) => {
                await searchFor(target, 'Kompas Window App', WINDOW_APP_ID);
                const index = target.resultIds.indexOf(WINDOW_APP_ID);
                for (let step = 0; step < index; step++) tapKey(keyboard, Clutter.KEY_Down);
                await waitFor(`row ${index} to be selected`, () => selectedRow() === index);
                ctrlEnter(keyboard);
                await waitFor('Ctrl+Enter to close the popup', () => !target.isOpen);
                await waitFor('the running app to open another window', () => windowAppWindows().length > before.length, CLIENT_LIMIT_MS);
            });
        });
    } finally {
        // The client opens its two titled windows again; other checks expect one of each.
        await closeExtraWindows(windows);
    }
}

// Section 6.2: a click on a window row gives that window the focus.
async function windowClick() {
    const { alpha, beta } = await requireTestWindows();
    await focusWindow(beta);
    await withOpenPopup(async (target) => {
        await withPointer(async (pointer) => {
            await searchFor(target, 'Window Alpha', windowResultId(alpha));
            await moveToCentre(pointer, rowFor(target, windowResultId(alpha)));
            click(pointer);
            await waitFor('the click to close the popup', () => !target.isOpen);
            await waitFor('the Alpha window to have focus', () => global.display.focus_window === alpha);
        });
    });
}

// Section 6.2: a window on another workspace makes that workspace active.
// NOTE: js/ui/windowManager.js (tag 51.2) keeps one empty workspace last, so after the move
// the shell may add another; the check only reads the window's and the active index.
async function windowWorkspace() {
    const { alpha, beta } = await requireTestWindows();
    const manager = global.workspace_manager;
    await focusWindow(beta);
    if (manager.get_n_workspaces() < 2) manager.append_new_workspace(false, global.get_current_time());
    alpha.change_workspace_by_index(1, false);
    try {
        await waitFor('the Alpha window to move to workspace 1', () => alpha.get_workspace()?.index() === 1);
        assert(manager.get_active_workspace_index() === 0, `workspace ${manager.get_active_workspace_index()} is active, expected 0`);
        await withOpenPopup(async (target) => {
            await withKeyboard(async (keyboard) => {
                await searchFor(target, 'Window Alpha', windowResultId(alpha));
                assert(target.resultIds[0] === windowResultId(alpha), listed(target));
                tapKey(keyboard, Clutter.KEY_Return);
                await waitFor('workspace 1 to become active', () => manager.get_active_workspace_index() === 1);
                await waitFor('the Alpha window to have focus', () => global.display.focus_window === alpha);
            });
        });
    } finally {
        alpha.change_workspace_by_index(0, false);
        manager.get_workspace_by_index(0).activate_with_focus(beta, global.get_current_time());
        await waitFor('workspace 0 to become active again', () => manager.get_active_workspace_index() === 0);
    }
}

// Section 6.2: activating a window from the popup over the overview hides the overview.
async function overviewHides() {
    const { alpha, beta } = await requireTestWindows();
    await focusWindow(alpha);
    Main.overview.show();
    await waitFor('the overview to show', () => Main.overview.visible && !Main.overview.animationInProgress);
    try {
        await withOpenPopup(async (target) => {
            await searchFor(target, 'Window Beta', windowResultId(beta));
            const row = firstRow();
            assert(row, 'no kompas-row actor for the first result');
            row.emit('clicked', 1);
            await waitFor('the overview to hide after an activation', () => !Main.overview.visible);
            await waitFor('the Beta window to have focus', () => global.display.focus_window === beta);
        });
    } finally {
        Main.overview.hide();
        await waitFor('the overview to finish hiding', () => !Main.overview.visible && !Main.overview.animationInProgress);
    }
}

// Section 6.2: a result whose window closed after the search does nothing; Mutter warns on an
// unmanaged window.
async function windowClosed() {
    const { alpha } = await requireTestWindows();
    await focusWindow(alpha);
    const warnings = logLines('unmanaged window');
    await overAlphaWithBetaFirst(async (target, keyboard, beta) => {
        beta.delete(global.get_current_time());
        await waitFor('the Beta window to close', () => testWindow(BETA_TITLE) === null);
        tapKey(keyboard, Clutter.KEY_Return);
        await waitFor('Enter to close the popup', () => !target.isOpen);
    });
    assert(logLines('unmanaged window') === warnings, 'Kompas activated the closed window');
}

// Section 13.2: the test windows close, so the checks after it start without them.
async function windowCleanupCheck() {
    await windowCleanup();
}

export const windowChecks = [
    ['window-search', windowSearch],
    ['window-by-app-name', windowByAppName],
    ['row-layout', rowLayout],
    ['row-accessible-names', rowAccessibleNames],
    ['windows-card-below-apps', windowsCardBelowApps],
    ['window-enter', windowEnter],
    ['ctrl-enter-window', ctrlEnterWindow],
    ['ctrl-enter-new-window', ctrlEnterNewWindow],
    ['window-click', windowClick],
    ['window-workspace', windowWorkspace],
    ['overview-hides', overviewHides],
    ['window-closed', windowClosed],
    ['window-cleanup', windowCleanupCheck],
];
