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
    closeExtraWindows,
    ctrlEnter,
    firstRow,
    focusWindow,
    listed,
    logLines,
    moveToCentre,
    requireTestWindows,
    rowFor,
    rowParts,
    searchFor,
    selectedRow,
    tapKey,
    testWindow,
    waitFor,
    waitForLayout,
    windowAppWindows,
    windowCleanup,
    windowResultId,
    withKeyboard,
    withOpenPopup,
    withPointer,
} from './helpers.js';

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

// Section 5.2 and section 6.2: only the window row carries a kind icon, the app row's icon and text
// start where the window row's do, and each row has the right line 2.
async function rowLayout() {
    const { alpha } = await requireTestWindows();
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Window', windowResultId(alpha));
        await searchFor(target, 'Kompas Window', WINDOW_APP_ID);
        await waitForLayout(target, [windowResultId(alpha), WINDOW_APP_ID]);
        const window = rowParts(target, windowResultId(alpha));
        const app = rowParts(target, WINDOW_APP_ID);
        assert(window.kind === 'focus-windows-symbolic', `window row kind icon: ${window.kind}`);
        assert(app.kind === null, `app row kind icon: ${app.kind}`);
        assert(window.kindWidth > 0 && window.kindWidth === app.kindWidth, `kind column width: window ${window.kindWidth}, app ${app.kindWidth}`);
        assert(window.iconX !== null && window.iconX === app.iconX, `icon x: window ${window.iconX}, app ${app.iconX}`);
        assert(window.textX !== null && window.textX === app.textX, `text x: window ${window.textX}, app ${app.textX}`);
        assert(window.description === 'Kompas Window App', `window row line 2: ${window.description}`);
        // The window app's desktop file has no Comment, so its row has one line.
        assert(app.description === null, `app row without a comment has line 2: ${app.description}`);

        await searchFor(target, 'Kompas Test App', APP_ID);
        const described = rowParts(target, APP_ID);
        const comment = 'Invented application for the headless shell test';
        assert(described.description === comment, `app row line 2: ${described.description}`);
    });
}

// Section 5.2: a row is labelled by its line 1 and described by its line 2, as the overview's
// list results are; a one-line row has no description.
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
        assert(app.describedBy === comment, `app row described by [${app.describedBy}]`);
    });
}

// Section 6.2: a matching window ranks right above the app that owns it.
async function windowAboveApp() {
    const { alpha, beta } = await requireTestWindows();
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Window', WINDOW_APP_ID);
        const ids = [...target.resultIds];
        const app = ids.indexOf(WINDOW_APP_ID);
        const above = ids.slice(Math.max(0, app - 2), app).sort();
        const expected = [windowResultId(alpha), windowResultId(beta)].sort();
        assert(above.join() === expected.join(), `the rows right above ${WINDOW_APP_ID} are not its windows: [${ids.join(', ')}]`);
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
    ['window-above-app', windowAboveApp],
    ['window-enter', windowEnter],
    ['ctrl-enter-window', ctrlEnterWindow],
    ['ctrl-enter-new-window', ctrlEnterNewWindow],
    ['window-click', windowClick],
    ['window-workspace', windowWorkspace],
    ['overview-hides', overviewHides],
    ['window-closed', windowClosed],
    ['window-cleanup', windowCleanupCheck],
];
