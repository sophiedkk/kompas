// Checks for result actions (docs/architecture.md sections 7.1 and 7.3). Tab replaces the
// results with the selected result as a header and one row per action.

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';

import {
    CLIP_ID,
    CLIP_TERM,
    CLIP_TEXT,
    FAST_PROVIDER,
    FILE_MANAGER_ERROR,
    FILES_FAIL_URI,
    FILES_PATH,
    FILES_PROVIDER,
    FILES_TERM,
    FILES_TRASH_URI,
    FILES_URI,
    fileManager,
    LINES_ID,
    LINES_TERM,
    LINES_TEXT,
    providerResultId,
    testProviders,
    withProviderQuery,
} from './fake-providers.js';
import {
    APP_ID,
    accessibleParts,
    BETA_TITLE,
    CLIENT_LIMIT_MS,
    WINDOW_APP_ID,
    assert,
    childNamed,
    click,
    clipboardHolds,
    closeExtraWindows,
    findActor,
    findActors,
    kompasLogLines,
    listed,
    hoverUntil,
    moveToCentre,
    requireTestWindows,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    sendKey,
    setClipboard,
    tapKey,
    testWindow,
    waitFor,
    windowAppWindows,
    windowCleanup,
    windowResultId,
    withKeyboard,
    withOpenPopup,
    withPointer,
    withoutOsd,
    actionsBeforeForget,
} from './helpers.js';

function actionHeaderName() {
    const header = findActors('kompas-action-header')[0];
    return header ? (childNamed(header, 'kompas-row-name')?.text ?? null) : null;
}

function actionLabels() {
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label')?.text ?? null);
}

function selectedAction() {
    return findActors('kompas-action-row').findIndex((row) => row.has_style_pseudo_class('selected'));
}

async function showActions(keyboard, name) {
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor(`the action list for ${name}`, () => actionHeaderName() === name);
}

async function runAction(keyboard, label) {
    const index = actionLabels().indexOf(label);
    assert(index !== -1, `no ${label} action: [${actionLabels().join(', ')}]`);
    for (let step = 0; step < index; step++) tapKey(keyboard, Clutter.KEY_Down);
    await waitFor(`${label} to be selected`, () => selectedAction() === index);
    tapKey(keyboard, Clutter.KEY_Return);
}

// Searches `query` until `id` is listed, selects it and shows its action list, titled `name`,
// then hands the keyboard to `body`.
async function withActionList(target, query, id, name, body) {
    await searchFor(target, query, id);
    await withKeyboard(async (keyboard) => {
        await selectResult(keyboard, target, id);
        await showActions(keyboard, name);
        await body(keyboard);
    });
}

// Section 7.1: the test app is not running, so it offers Open, New Window, Set Alias, Set Hotkey and
// Show Preview, and no Quit.
async function actionListTab() {
    await withOpenPopup(async (target) => {
        await withKeyboard(async (keyboard) => {
            await searchFor(target, 'Kompas', APP_ID);
            const index = await selectResult(keyboard, target, APP_ID);
            const results = target.resultIds.length;
            await showActions(keyboard, 'Kompas Test App');
            const labels = actionsBeforeForget(actionLabels(), APP_ID, 'Kompas').join(', ');
            assert(labels === 'Open, New Window, Set Alias…, Set Hotkey…, Show Preview', `the action list shows [${labels}]`);
            assert(selectedAction() === 0, `action ${selectedAction()} is selected, expected the default`);
            assert(findActors('kompas-row').length === 0, 'result rows show beside the action list');
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select the second action', () => selectedAction() === 1);
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('Escape to show the results again', () => findActors('kompas-row').length === results);
            assert(target.isOpen, 'Escape in the action list closed the popup');
            assert(actionHeaderName() === null, 'the action header stays after Escape');
            assert(selectedRow() === index, `row ${selectedRow()} is selected after Escape, expected ${index}`);
            await showActions(keyboard, 'Kompas Test App');
            tapKey(keyboard, Clutter.KEY_Tab);
            await waitFor('Tab to show the results again', () => findActors('kompas-row').length === results);
            assert(selectedRow() === index, `row ${selectedRow()} is selected after Tab, expected ${index}`);
        });
    });
}

// Section 5.2 and section 7.1: the action header is a push button named "Back", described by its
// result's name and comment, and each action row is labelled by its action. Section 7.4: a row
// with a key is described by it.
async function actionListAccessibleNames() {
    await withOpenPopup(async (target) => {
        await withActionList(target, 'Kompas', APP_ID, 'Kompas Test App', () => {
            const accessible = findActor('kompas-action-header').get_accessible();
            assert(accessible.get_name() === 'Back', `action header named ${accessible.get_name()}`);
            const role = accessible.get_role();
            assert(role === Atk.Role.PUSH_BUTTON, `action header role: ${Atk.role_get_name(role)}`);
            const header = accessibleParts(findActor('kompas-action-header'));
            const comment = 'Invented application for the headless shell test';
            assert(header.describedBy === `Kompas Test App, ${comment}`, `action header described by [${header.describedBy}]`);
            const rows = findActors('kompas-action-row').map((row) => accessibleParts(row));
            const labels = actionsBeforeForget(rows.map((row) => row.labelledBy), APP_ID, 'Kompas').join('; ');
            assert(labels === 'Open; New Window; Set Alias…; Set Hotkey…; Show Preview', `action rows labelled by [${labels}]`);
            const keys = rows.slice(0, labels.split('; ').length).map((row) => row.describedBy).join('; ');
            assert(keys === '; Ctrl+Enter; ; ; F9', `action rows described by [${keys}]`);
        });
    });
}

// Section 7.1: Shift+F10 and the Menu key open and close the action list, as Tab does.
async function actionListMenuKeys() {
    await withOpenPopup(async (target) => {
        await withKeyboard(async (keyboard) => {
            await searchFor(target, 'Kompas', APP_ID);
            const index = await selectResult(keyboard, target, APP_ID);
            const results = target.resultIds.length;
            sendKey(keyboard, Clutter.KEY_Shift_L, Clutter.KeyState.PRESSED);
            tapKey(keyboard, Clutter.KEY_F10);
            sendKey(keyboard, Clutter.KEY_Shift_L, Clutter.KeyState.RELEASED);
            await waitFor('Shift+F10 to show the action list', () => actionHeaderName() === 'Kompas Test App');
            tapKey(keyboard, Clutter.KEY_Menu);
            await waitFor('Menu to show the results again', () => findActors('kompas-row').length === results);
            assert(selectedRow() === index, `row ${selectedRow()} is selected after Menu, expected ${index}`);
            tapKey(keyboard, Clutter.KEY_Menu);
            await waitFor('Menu to show the action list', () => actionHeaderName() === 'Kompas Test App');
        });
    });
}

// Section 7.1: a letter typed in the action list searches again.
async function actionListTyping() {
    await withOpenPopup((target) =>
        withActionList(target, 'Kompas Tes', APP_ID, 'Kompas Test App', async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_t);
            await waitFor('typing to show the results again', () => actionHeaderName() === null && findActors('kompas-row').length > 0);
            assert(findActor('kompas-entry').get_text() === 'Kompas Test', `the entry holds ${findActor('kompas-entry').get_text()}`);
            assert(target.resultIds[0] === APP_ID, listed(target));
        }),
    );
}

// Section 5.6: a secondary click on a row shows its action list.
async function actionListSecondaryClick() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas', APP_ID);
        await withPointer(async (pointer) => {
            await moveToCentre(pointer, rowFor(target, APP_ID));
            click(pointer, Clutter.BUTTON_SECONDARY);
            await waitFor('a secondary click to show the action list', () => actionHeaderName() === 'Kompas Test App');
            assert(target.isOpen, 'a secondary click closed the popup');
            assert(selectedAction() === 0, `action ${selectedAction()} is selected, expected the default`);
        });
    });
}

// Section 7.1: a click on the action list's header goes back to the results with the same
// result selected and the popup open.
async function actionListBackClick() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas', APP_ID);
        const index = target.resultIds.indexOf(APP_ID);
        await withPointer(async (pointer) => {
            await moveToCentre(pointer, rowFor(target, APP_ID));
            click(pointer, Clutter.BUTTON_SECONDARY);
            await waitFor('a secondary click to show the action list', () => actionHeaderName() === 'Kompas Test App');
            const header = findActor('kompas-action-header');
            assert(childNamed(header, 'kompas-back-icon').icon_name === 'go-previous-symbolic', `the back arrow is ${childNamed(header, 'kompas-back-icon').icon_name}`);
            // The header stands above the clicked tile, so the pointer travels to it, and a press
            // sent while that motion is still queued reaches nothing (hoverUntil).
            let moved = false;
            header.connect('captured-event', (_header, event) => {
                moved ||= event.type() === Clutter.EventType.MOTION;
                return Clutter.EVENT_PROPAGATE;
            });
            await hoverUntil(pointer, header, 'the header to get a motion', () => moved);
            click(pointer);
            await waitFor('a click on the header to show the results again', () => actionHeaderName() === null && findActors('kompas-row').length > 0);
        });
        assert(target.isOpen, 'a click on the back button closed the popup');
        assert(selectedRow() === index, `row ${selectedRow()} is selected after Back, expected ${index}`);
    });
}

// Section 5.6: moving the pointer onto an action row selects it.
async function actionListHover() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas', APP_ID);
        await withPointer(async (pointer) => {
            await moveToCentre(pointer, rowFor(target, APP_ID));
            click(pointer, Clutter.BUTTON_SECONDARY);
            await waitFor('a secondary click to show the action list', () => actionHeaderName() === 'Kompas Test App');
            assert(selectedAction() === 0, `action ${selectedAction()} is selected, expected the default`);
            // The list can end above the pointer, and the first motion onto a new row can
            // then reach the actor the pointer was on before, so the pointer moves until
            // the row is selected, as a hand does.
            await hoverUntil(pointer, findActors('kompas-action-row')[1], 'the hovered action to be selected', () => selectedAction() === 1);
        });
    });
}

// Section 7.1: the running window app offers Quit, and New Window opens another window.
async function actionAppNewWindow() {
    const windows = await requireTestWindows();
    const before = windowAppWindows().length;
    try {
        await withOpenPopup((target) =>
            withActionList(target, 'Kompas Window App', WINDOW_APP_ID, 'Kompas Window App', async (keyboard) => {
                const labels = actionsBeforeForget(actionLabels(), WINDOW_APP_ID, 'Kompas Window App').join(', ');
                assert(labels === 'Open, New Window, Quit, Set Alias…, Set Hotkey…, Show Preview', `the running app's action list shows [${labels}]`);
                await runAction(keyboard, 'New Window');
                await waitFor('New Window to close the popup', () => !target.isOpen);
                await waitFor('the app to open another window', () => windowAppWindows().length > before, CLIENT_LIMIT_MS);
            }),
        );
    } finally {
        await closeExtraWindows(windows);
    }
}

// Section 7.1: Quit closes every window of the app.
async function actionAppQuit() {
    await requireTestWindows();
    await withOpenPopup((target) =>
        withActionList(target, 'Kompas Window App', WINDOW_APP_ID, 'Kompas Window App', async (keyboard) => {
            await runAction(keyboard, 'Quit');
            await waitFor('Quit to close the popup', () => !target.isOpen);
        }),
    );
    await waitFor('Quit to close the app windows', () => windowAppWindows().length === 0, CLIENT_LIMIT_MS);
}

// Section 7.1: Close on a window row closes that window.
async function actionWindowClose() {
    const { beta } = await requireTestWindows();
    await withOpenPopup((target) =>
        withActionList(target, 'Window Beta', windowResultId(beta), BETA_TITLE, async (keyboard) => {
            const labels = actionLabels().join(', ');
            assert(labels === 'Switch, Close', `the window's action list shows [${labels}]`);
            await runAction(keyboard, 'Close');
            await waitFor('Close to close the popup', () => !target.isOpen);
        }),
    );
    await waitFor('the Beta window to close', () => testWindow(BETA_TITLE) === null, CLIENT_LIMIT_MS);
}

// Section 7.3: Copy calls ActivateResult first, then copies clipboardText, as the shell does.
// Section 7.2: a plain Copy shows no OSD.
async function providerCopy() {
    setClipboard('kompas-test placeholder');
    await withoutOsd(() => withProviderQuery(CLIP_TERM, async (target) => {
        const id = providerResultId(FAST_PROVIDER, CLIP_ID);
        await withActionList(target, CLIP_TERM, id, `Probe ${CLIP_ID}`, async (keyboard) => {
            const labels = actionLabels().join(', ');
            assert(labels === 'Paste, Copy, Search in Kompas Test App', `the action list shows [${labels}]`);
            await runAction(keyboard, 'Copy');
            await waitFor('Copy to close the popup', () => !target.isOpen);
        });
        await waitFor('ActivateResult on the clipboard result', () => testProviders.fast.activated.some((call) => call.id === CLIP_ID));
        await clipboardHolds(CLIP_TEXT);
    }));
}

// Section 7.3: Enter on a result whose clipboard text has a line break copies and never pastes.
async function providerLinesCopy() {
    setClipboard('kompas-test placeholder');
    await withProviderQuery(LINES_TERM, async (target) => {
        const id = providerResultId(FAST_PROVIDER, LINES_ID);
        await withActionList(target, LINES_TERM, id, `Probe ${LINES_ID}`, async (keyboard) => {
            const labels = actionLabels().join(', ');
            assert(labels === 'Copy, Search in Kompas Test App', `the action list shows [${labels}]`);
            await runAction(keyboard, 'Copy');
            await waitFor('Copy to close the popup', () => !target.isOpen);
        });
        await clipboardHolds(LINES_TEXT);
    });
}

// Shows the action list of a Files result, checks its labels and runs `label`, then `after`
// while the fakes still hold what the action did.
async function runFilesAction(uri, expectedLabels, label, after) {
    await withProviderQuery(FILES_TERM, async (target) => {
        await withActionList(target, FILES_TERM, providerResultId(FILES_PROVIDER, uri), `Probe ${uri}`, async (keyboard) => {
            const labels = actionsBeforeForget(actionLabels(), providerResultId(FILES_PROVIDER, uri), FILES_TERM).join(', ');
            assert(labels === expectedLabels, `the action list of ${uri} shows [${labels}]`);
            await runAction(keyboard, label);
            await waitFor(`${label} to close the popup`, () => !target.isOpen);
        });
        await after();
    });
}

// Section 7.1: Show in Files calls ShowItems with the URI and an empty startup id.
async function filesShowInFiles() {
    await runFilesAction(FILES_URI, 'Open, Show in Files, Copy Path, Show Preview, Search in Kompas Files', 'Show in Files', async () => {
        await waitFor('ShowItems on the file manager', () => fileManager.shown.length > 0);
        const [{ uris, startupId }] = fileManager.shown;
        assert(uris.join(' ') === FILES_URI && startupId === '', `ShowItems got [${uris.join(', ')}] and ${JSON.stringify(startupId)}`);
        assert(testProviders.files.activated.length === 0, 'Show in Files also called ActivateResult');
    });
}

// Section 7.1: a file manager that refuses ShowItems: Kompas logs the D-Bus error name,
// without the path, and opens the result instead.
async function filesShowFallback() {
    const before = kompasLogLines(FILE_MANAGER_ERROR);
    await runFilesAction(FILES_FAIL_URI, 'Open, Show in Files, Copy Path, Show Preview, Search in Kompas Files', 'Show in Files', async () => {
        await waitFor('ActivateResult after the refused ShowItems', () => testProviders.files.activated.some((call) => call.id === FILES_FAIL_URI));
        await waitFor(`a Kompas log line that names ${FILE_MANAGER_ERROR}`, () => kompasLogLines(FILE_MANAGER_ERROR) > before);
        assert(kompasLogLines('kompas-fail') === 0, 'a Kompas log line carries the path');
    });
}

// Section 7.1: Copy Path puts the file's path on the clipboard.
async function filesCopyPath() {
    setClipboard('kompas-test placeholder');
    await runFilesAction(FILES_URI, 'Open, Show in Files, Copy Path, Show Preview, Search in Kompas Files', 'Copy Path', () => clipboardHolds(FILES_PATH));
}

// Section 7.1: get_path() gives no path for a trash URI, so the result offers no Copy Path.
async function filesNoPath() {
    await runFilesAction(FILES_TRASH_URI, 'Open, Show in Files, Search in Kompas Files', 'Open', async () => {
        await waitFor('ActivateResult on the trash result', () => testProviders.files.activated.some((call) => call.id === FILES_TRASH_URI));
    });
}

// Section 13.2: action-window-close leaves the Alpha window open, and the run ends without it.
async function windowCleanupAfterActions() {
    await windowCleanup();
}

export const actionChecks = [
    ['action-list-tab', actionListTab],
    ['action-list-menu-keys', actionListMenuKeys],
    ['action-list-accessible-names', actionListAccessibleNames],
    ['action-list-typing', actionListTyping],
    ['action-list-secondary-click', actionListSecondaryClick],
    ['action-list-back-click', actionListBackClick],
    ['action-list-hover', actionListHover],
    ['action-app-new-window', actionAppNewWindow],
    ['action-app-quit', actionAppQuit],
    ['action-window-close', actionWindowClose],
    ['provider-copy', providerCopy],
    ['provider-lines-copy', providerLinesCopy],
    ['files-show-in-files', filesShowInFiles],
    ['files-show-fallback', filesShowFallback],
    ['files-copy-path', filesCopyPath],
    ['files-no-path', filesNoPath],
    ['window-cleanup-after-actions', windowCleanupAfterActions],
];
