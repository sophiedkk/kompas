// Checks for an app's own actions (docs/architecture.md section 7.5). The harness writes the
// invented app and its actions.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {
    accessibleParts,
    assert,
    childNamed,
    CLIENT_LIMIT_MS,
    findActors,
    kompasLogLines,
    listed,
    rowFor,
    searchFor,
    selectResult,
    tapKey,
    waitFor,
    withEmptyState,
    withKeyboard,
    withOpenPopup,
} from './helpers.js';
import { historyEntries } from './history-checks.js';

const BROWSER = 'vellichor-browser.desktop';
const PRIVATE = `app-action:${BROWSER}:private-window`;
const marker = (id) => GLib.build_filenamev([GLib.get_home_dir(), `kompas-action-${id}`]);

function actionLabels() {
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label')?.text ?? null);
}

async function openBrowserActions(keyboard, target) {
    await searchFor(target, 'vellichor', BROWSER);
    await selectResult(keyboard, target, BROWSER);
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
}

// Runs the selected result's action named `label` from the open action list.
async function runRow(keyboard, label) {
    const index = actionLabels().indexOf(label);
    assert(index !== -1, `no ${label} action: [${actionLabels().join(', ')}]`);
    for (let step = 0; step < index; step++) tapKey(keyboard, Clutter.KEY_Down);
    await waitFor(`${label} to be selected`, () => findActors('kompas-action-row')[index].has_style_pseudo_class('selected'));
    tapKey(keyboard, Clutter.KEY_Return);
}

// Section 7.5: New Window once, then at most 8 of the app's own, then Kompas's other actions.
async function appOwnActions() {
    await withOpenPopup((target) =>
        withKeyboard(async (keyboard) => {
            await openBrowserActions(keyboard, target);
            const own = ['New Private Window', ...[1, 2, 3, 4, 5, 6, 7].map((n) => `Open Ledger ${n}`)];
            const wanted = ['Open', 'New Window', ...own, 'Set Alias…', 'Set Hotkey…'];
            assert(actionLabels().join() === wanted.join(), `the actions are [${actionLabels().join(', ')}]`);
        })
    );
}

// Section 7.5: an action runs its command, and counts as a pick of the app.
async function appOwnActionRuns() {
    GLib.unlink(marker('ledger-2'));
    await withOpenPopup((target) =>
        withKeyboard(async (keyboard) => {
            await openBrowserActions(keyboard, target);
            await runRow(keyboard, 'Open Ledger 2');
            await waitFor('the popup to close', () => !target.isOpen);
        })
    );
    await waitFor('the action to run', () => GLib.file_test(marker('ledger-2'), GLib.FileTest.EXISTS));
    await waitFor('the pick of the app', () => historyEntries().some((entry) => entry.id === BROWSER && entry.prefix === 'vellichor'));
}

// Section 7.5, and section 8.4: words of the app and of the action find it, and it stands among the
// recent picks once run.
async function appActionFound() {
    GLib.unlink(marker('private-window'));
    await withOpenPopup(async (target) => {
        await searchFor(target, 'vellichor private', PRIVATE);
        const row = rowFor(target, PRIVATE);
        assert(childNamed(row, 'kompas-row-name').text === 'New Private Window', 'the tile has another name');
        const { description } = accessibleParts(row);
        assert(description === 'Vellichor Browser', `the tile is described as ${description}`);
        row.emit('clicked', 1);
        assert(!target.isOpen, 'the popup is still open after the action');
    });
    await waitFor('the action to run', () => GLib.file_test(marker('private-window'), GLib.FileTest.EXISTS));
    await waitFor('the pick of the action', () => historyEntries().some((entry) => entry.id === PRIVATE));
    await withEmptyState('recent', () =>
        withOpenPopup(async (target) => {
            await waitFor('the action among the recent picks', () => target.resultIds.includes(PRIVATE));
        })
    );
}

// Section 7.5: words of the action alone find no action.
async function appActionNeedsTheApp() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'private window', 'web-search');
        await waitFor('the providers to answer', () => !target.searching);
        assert(!target.resultIds.includes(PRIVATE), listed(target));
    });
}

async function rewrite(file, contents) {
    const system = Shell.AppSystem.get_default();
    let changed = false;
    const id = system.connect('installed-changed', () => {
        changed = true;
    });
    try {
        file.replace_contents(contents, null, false, Gio.FileCreateFlags.NONE, null);
        await waitFor('the apps to be read again', () => changed, CLIENT_LIMIT_MS);
    } finally {
        system.disconnect(id);
    }
}

// Section 7.5: an action the desktop file dropped while it was listed runs nothing. The Exec
// line changes too: the shell reads an app anew only for such a change.
async function appActionGone() {
    const file = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_data_dir(), 'applications', BROWSER]));
    const [, original] = file.load_contents(null);
    const text = new TextDecoder().decode(original);
    GLib.unlink(marker('ledger-1'));
    const warnings = kompasLogLines('no longer names the action');
    await withOpenPopup((target) =>
        withKeyboard(async (keyboard) => {
            await openBrowserActions(keyboard, target);
            try {
                const dropped = text.replace('\nExec=true\n', '\nExec=false\n').replace(/^Actions=.*$/m, 'Actions=');
                await rewrite(file, new TextEncoder().encode(dropped));
                await runRow(keyboard, 'Open Ledger 1');
                await waitFor('the warning', () => kompasLogLines('no longer names the action') === warnings + 1);
            } finally {
                await rewrite(file, original);
            }
        })
    );
    assert(!GLib.file_test(marker('ledger-1'), GLib.FileTest.EXISTS), 'the dropped action ran');
}

export const appChecks = [
    ['app-own-actions', appOwnActions],
    ['app-own-action-runs', appOwnActionRuns],
    ['app-action-found', appActionFound],
    ['app-action-needs-the-app', appActionNeedsTheApp],
    ['app-action-gone', appActionGone],
];
