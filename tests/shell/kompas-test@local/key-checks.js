// Checks for the keys that Kompas shows (docs/architecture.md sections 5.9, 7.4 and 9.3): beside
// an action, and in the preferences' Keyboard group.

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    ALPHA_TITLE,
    APP_ID,
    BETA_TITLE,
    CLIENT_LIMIT_MS,
    LAUNCH_ID,
    WEB_ID,
    WINDOW_APP_ID,
    accessibleParts,
    assert,
    childNamed,
    click,
    closeExtraWindows,
    ctrlEnter,
    findActor,
    findActors,
    kompas,
    moveToCentre,
    requireTestWindows,
    rowFor,
    searchFor,
    selectResult,
    sendKey,
    tapKey,
    testWindow,
    waitFor,
    windowAppWindows,
    windowCleanup,
    windowResultId,
    withKeyboard,
    withOpenPopup,
    withPointer,
    actionsBeforeForget,
} from './helpers.js';
import { closeAfterDialog, dialogDrawn, focusedPrefsWindow, windowUndimmed, withStandInKeyboard } from './alias-checks.js';
import { actionLabels, details, openPane, pane, paneName } from './preview-checks.js';
import { withPrefsWindow } from './settings-checks.js';
import { snippetId, withSnippets } from './snippet-checks.js';

const DARK_ID = 'command:dark-style';
const KEYS_CLIENT_LIMIT_MS = 30000;

async function showActions(keyboard, target, id) {
    await selectResult(keyboard, target, id);
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor('the action list', () => actionLabels().length > 0);
}

async function selectAction(keyboard, label) {
    const index = actionLabels().indexOf(label);
    assert(index !== -1, actionLabels().join(', '));
    for (let step = 0; step < index; step++) tapKey(keyboard, Clutter.KEY_Down);
    await waitFor(`${label} to be selected`, () => findActors('kompas-action-row')[index].has_style_pseudo_class('selected'));
}

async function backToResults(keyboard) {
    tapKey(keyboard, Clutter.KEY_Escape);
    await waitFor('the results', () => actionLabels().length === 0);
}

// The action rows as "label" or "label [key]".
function shownKeys() {
    return findActors('kompas-action-row').map((row) => {
        const key = childNamed(row, 'kompas-action-key');
        const label = childNamed(row, 'kompas-action-label').text;
        return key === null ? label : `${label} [${key.text}]`;
    });
}

// A screen reader names the row by its label and reads the key as its description.
function assertKeysRead() {
    for (const row of findActors('kompas-action-row')) {
        const label = childNamed(row, 'kompas-action-label').text;
        const key = childNamed(row, 'kompas-action-key')?.text ?? '';
        const parts = accessibleParts(row);
        assert(parts.labelledBy === label && parts.describedBy === key, `${label} is read as ${JSON.stringify(parts)}`);
    }
}

// The key stands at the end of its row, dimmed.
function assertKeysAtEnd(rtl) {
    const rows = findActors('kompas-action-row').filter((row) => childNamed(row, 'kompas-action-key') !== null);
    for (const row of rows) {
        const key = childNamed(row, 'kompas-action-key');
        const [whole, own, label] = [row, key, childNamed(row, 'kompas-action-label')].map((actor) => actor.get_transformed_extents());
        const gap = rtl ? own.get_x() - whole.get_x() : whole.get_x() + whole.get_width() - (own.get_x() + own.get_width());
        const after = rtl ? own.get_x() + own.get_width() <= label.get_x() + 0.5 : label.get_x() + label.get_width() <= own.get_x() + 0.5;
        const padding = row.get_theme_node().get_padding(rtl ? 3 : 1);
        assert(after && Math.abs(gap - padding) <= 1, `a key stands ${gap} px from the end of its row, padding ${padding}`);
        assert(key.opacity < 255, `a key has opacity ${key.opacity}`);
    }
}

// Section 7.4: the action list shows F9 beside the preview and Ctrl+Enter beside New Window, the
// keys that run them from the results, and no key beside any other action.
async function actionKeys() {
    const root = findActor('kompas-popup');
    const old = root.get_text_direction();
    try {
        for (const rtl of [false, true]) {
            root.set_text_direction(rtl ? Clutter.TextDirection.RTL : Clutter.TextDirection.LTR);
            await withOpenPopup(async (target) => {
                await searchFor(target, 'Kompas Test', APP_ID);
                await withKeyboard(async (keyboard) => {
                    await showActions(keyboard, target, APP_ID);
                    const expected = 'Open, New Window [Ctrl+Enter], Set Alias…, Set Hotkey…, Show Preview [F9]';
                    assert(actionsBeforeForget(shownKeys(), APP_ID, 'Kompas Test').join(', ') === expected, shownKeys().join(', '));
                    assertKeysRead();
                    const own = (labels) => actionsBeforeForget(labels, APP_ID, 'Kompas Test');
                    await waitFor('the rows to be laid out', () => findActors('kompas-action-row').every((row) => row.has_allocation()));
                    assertKeysAtEnd(rtl);
                    tapKey(keyboard, Clutter.KEY_F9);
                    await waitFor('F9 to relabel the row', () => own(actionLabels()).at(-1) === 'Hide Preview');
                    assert(own(shownKeys()).at(-1) === 'Hide Preview [F9]', shownKeys().join(', '));
                    // The open pane describes the selected row as well (section 5.9).
                    const hide = accessibleParts(findActors('kompas-action-row')[actionLabels().indexOf('Hide Preview')]);
                    assert(hide.labelledBy === 'Hide Preview' && hide.describedBy.split(', ').includes('F9'), JSON.stringify(hide));
                    tapKey(keyboard, Clutter.KEY_F9);
                    await waitFor('F9 to close the pane', () => own(actionLabels()).at(-1) === 'Show Preview');
                });
            });
        }
    } finally {
        root.set_text_direction(old);
    }
}

async function runShowPreview(keyboard, id, query) {
    assert(actionsBeforeForget(actionLabels(), id, query).at(-1) === 'Show Preview', actionLabels().join(', '));
    await selectAction(keyboard, 'Show Preview');
    tapKey(keyboard, Clutter.KEY_Return);
    await waitFor('the pane to open', () => actionLabels().length === 0 && pane().visible);
}

// Section 7.4: a command and a snippet offer Show Preview, whose pane shows what their row does
// not; a window, whose pane would repeat its row, offers none.
async function previewOffered() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'dark', DARK_ID);
        await withKeyboard(async (keyboard) => {
            await showActions(keyboard, target, DARK_ID);
            await runShowPreview(keyboard, DARK_ID, 'dark');
            await waitFor('the command in the pane', () => paneName() === 'Dark Style' && details() !== '');
        });
    });
    await withSnippets([['keys-1', 'Kompas keys note', 'First invented line\nSecond invented line']], () =>
        withOpenPopup(async (target) => {
            const id = snippetId('keys-1');
            await searchFor(target, 'keys note', id);
            await withKeyboard(async (keyboard) => {
                await showActions(keyboard, target, id);
                await runShowPreview(keyboard, id, 'keys note');
                await waitFor('the whole text in the pane', () => details().includes('Second invented line'));
            });
        }),
    );
    await requireTestWindows();
    try {
        await withOpenPopup(async (target) => {
            const id = windowResultId(testWindow(ALPHA_TITLE));
            await searchFor(target, ALPHA_TITLE, id);
            await withKeyboard(async (keyboard) => {
                await showActions(keyboard, target, id);
                assert(actionLabels().join(', ') === 'Switch, Close', actionLabels().join(', '));
            });
        });
    } finally {
        await windowCleanup();
    }
}

// Section 5.9: the pane would repeat the web search row, so it shows nothing for that row.
async function previewWebRow() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Test', APP_ID);
        await waitFor('every provider to answer', () => !target.searching);
        await withKeyboard(async (keyboard) => {
            await openPane(keyboard);
            await selectResult(keyboard, target, WEB_ID);
            await waitFor('the pane to leave the web search row', () => !pane().visible);
            const row = rowFor(target, WEB_ID);
            const relation = row.get_accessible().ref_relation_set().get_relation_by_type(Atk.RelationType.DESCRIBED_BY);
            assert((relation?.get_target() ?? []).every((label) => label.get_name() !== paneName()), 'the web row is described by the pane');
            tapKey(keyboard, Clutter.KEY_Tab);
            await waitFor('the action list', () => actionLabels().join() === 'Open');
            assert(!pane().visible, 'the pane shows the web search in its action list');
            await backToResults(keyboard);
            await selectResult(keyboard, target, APP_ID);
            await waitFor('the pane to come back', () => pane().visible && paneName() === 'Kompas Test App');
        });
    });
}

// Section 7.4: in the action list, Ctrl+Enter runs New Window whichever action is selected, and
// without that action it acts as Enter does. A click with Ctrl held runs the row you click.
async function ctrlEnterActions() {
    const windows = await requireTestWindows();
    try {
        const before = windowAppWindows().length;
        await withOpenPopup((target) =>
            withKeyboard((keyboard) =>
                withPointer(async (pointer) => {
                    await searchFor(target, 'Kompas Window App', WINDOW_APP_ID);
                    await showActions(keyboard, target, WINDOW_APP_ID);
                    await moveToCentre(pointer, findActors('kompas-action-row')[actionLabels().indexOf('Show Preview')]);
                    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
                    click(pointer);
                    await waitFor('the clicked Show Preview to open the pane', () => actionLabels().length === 0 && pane().visible);
                    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
                    assert(windowAppWindows().length === before, 'Ctrl+click on Show Preview opened a window');
                    await showActions(keyboard, target, WINDOW_APP_ID);
                    await selectAction(keyboard, 'Hide Preview');
                    ctrlEnter(keyboard);
                    await waitFor('Ctrl+Enter to close the popup', () => !target.isOpen);
                    await waitFor('the running app to open another window', () => windowAppWindows().length > before, CLIENT_LIMIT_MS);
                }),
            ),
        );
        await closeExtraWindows(windows);
        const id = windowResultId(windows.beta);
        await withOpenPopup(async (target) => {
            await searchFor(target, BETA_TITLE, id);
            await withKeyboard(async (keyboard) => {
                await showActions(keyboard, target, id);
                await selectAction(keyboard, 'Close');
                ctrlEnter(keyboard);
                await waitFor('Ctrl+Enter to run Close', () => !target.isOpen && testWindow(BETA_TITLE) === null);
            });
        });
    } finally {
        await windowCleanup();
    }
}

// Runs tests/shell/kompas-keys-client.js and returns what it printed.
function keysClient() {
    const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.STDOUT_PIPE });
    launcher.setenv('WAYLAND_DISPLAY', GLib.getenv('WAYLAND_DISPLAY'), true);
    launcher.setenv('GSK_RENDERER', 'cairo', true);
    launcher.setenv('GTK_A11Y', 'none', true);
    const script = GLib.build_filenamev([GLib.get_user_data_dir(), 'kompas-keys-client.js']);
    const client = launcher.spawnv(['gjs', '-m', script, kompas().dir.get_path()]);
    return new Promise((resolve, reject) => {
        const limit = GLib.timeout_add(GLib.PRIORITY_DEFAULT, KEYS_CLIENT_LIMIT_MS, () => {
            client.force_exit();
            reject(new Error('the keys client did not answer'));
            return GLib.SOURCE_REMOVE;
        });
        client.communicate_utf8_async(null, null, (process, result) => {
            GLib.source_remove(limit);
            try {
                const [, output] = process.communicate_utf8_finish(result);
                resolve(JSON.parse(output));
            } catch (error) {
                reject(error);
            }
        });
    });
}

// Section 9.3: the row of the Keyboard group opens a dialog that lists the popup's keys, one at
// a time however often it is asked, and again after it closed.
async function prefsKeys() {
    const { group, row, keys, open, reopened } = await keysClient();
    assert(open === 1 && reopened === 1, `two activations show ${open} dialogs, one after closing shows ${reopened}`);
    assert(group === 'Keyboard' && row === 'Keyboard Shortcuts', `the group is ${group}, its row ${row}`);
    const expected = [
        ['Select the Previous or Next Result', '', 'Up Down <Control>p <Control>n'],
        ['Move a Page Up or Down', '', 'Page_Up Page_Down'],
        ['Move Along the Icons', 'While the text cursor is at the end', 'Left Right'],
        ['Run the Selected Result or Action', '', 'Return'],
        ['Open a New Window of an App', '', '<Control>Return'],
        ['Show or Hide the Actions', '', 'Tab Menu <Shift>F10'],
        ['Show or Hide the Preview', '', 'F9'],
        ['Go Back or Close Kompas', '', 'Escape'],
        ['Leave the Clipboard History or a Script’s Text', 'While the search is empty', 'BackSpace'],
        ['Open the Preferences', '', '<Control>comma'],
        ['Show the Keyboard Shortcuts', '', '<Control>question'],
    ];
    const listed = new Set(keys.map((key) => JSON.stringify(key)));
    const missing = expected.filter((key) => !listed.has(JSON.stringify(key)));
    assert(missing.length === 0 && listed.size === expected.length, `the dialog lists ${JSON.stringify(keys)}`);
}

function pressKeysShortcut(keyboard) {
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, Clutter.KEY_question);
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
}

// Ctrl+? is the HIG's shortcut for the dialog.
export async function openKeysByShortcut(keyboard, light = true) {
    await focusedPrefsWindow();
    pressKeysShortcut(keyboard);
    // dialogDrawn reads the light style's dimming.
    if (light) await dialogDrawn();
}

// Section 9.3: Ctrl+? opens the keys in the preferences window.
async function prefsKeysShortcut() {
    await withStandInKeyboard((keyboard) =>
        withPrefsWindow(async () => {
            await focusedPrefsWindow();
            await windowUndimmed();
            await openKeysByShortcut(keyboard);
            await closeAfterDialog();
        }),
    );
}

export const keyChecks = [
    ['prefs-keys-shortcut', prefsKeysShortcut],
    ['action-keys', actionKeys],
    ['ctrl-enter-actions', ctrlEnterActions],
    ['preview-offered', previewOffered],
    ['preview-web-row', previewWebRow],
    ['prefs-keys', prefsKeys],
];
