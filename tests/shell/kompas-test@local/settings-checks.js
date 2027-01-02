// Checks for the settings of docs/architecture.md section 9 (max-results, the popup's size and
// the preferences window) and for the popup following the system text size (section 5.2).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {
    KOMPAS_UUID,
    PREFS_APP,
    PREFS_LIMIT_MS,
    assert,
    closePrefsWindows,
    findActor,
    kompas,
    passDisplay,
    prefsWindows,
    requireTestWindows,
    rowFor,
    searchFor,
    selectedRow,
    WEB_ID,
    setFixtureState,
    settings,
    waitFor,
    windowCleanup,
    withCustomShortcut,
    withOpenPopup,
    withPortalShortcuts,
    withSetting,
} from './helpers.js';
import { describePrefsProcess, endPrefsProcess, prefsProcessId } from './prefs-process.js';

const KOMPAS_NAME = 'Kompas';
const LOCAL_QUERY = 'Kompas';
const LOCAL_ID = 'kompas-test-app.desktop';

function boxWidth() {
    return findActor('kompas-box').get_theme_node().get_width();
}

// Section 5.2.
// NOTE: text-scaling-factor sets Clutter's font-dpi (update_font_dpi in src/backends/meta-settings.c,
// Mutter 51.2), and St converts an em length through that resolution (get_length_from_term in
// src/st/st-theme-node.c, GNOME Shell 51.2), so the 40em box grows with the factor.
async function textScaling() {
    const iface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    await withOpenPopup(async () => {
        const normal = boxWidth();
        assert(normal > 0, `kompas-box has no width at the default text size: ${normal}`);
        await withSetting(iface, 'text-scaling-factor', new GLib.Variant('d', 1.5), async () => {
            await waitFor(`kompas-box to grow from ${normal} px at text-scaling-factor 1.5`, () => boxWidth() !== normal);
            const larger = boxWidth();
            assert(Math.abs(larger - normal * 1.5) <= 1, `kompas-box is ${larger} px at 1.5, ${normal} px at 1.0`);
        });
        await waitFor(`kompas-box to return to ${normal} px after the reset`, () => Math.abs(boxWidth() - normal) <= 0.5);
    });
}

function localResults() {
    return withOpenPopup(async (target) => {
        await searchFor(target, LOCAL_QUERY, LOCAL_ID);
        // Section 10.3: the web row is outside the cut.
        return target.resultIds.filter((id) => !id.startsWith('provider:') && id !== WEB_ID);
    });
}

// Section 9.1: Kompas reads max-results on each search, so a change applies to the next one.
async function maxResults() {
    const all = await localResults();
    assert(all.length > 2, `"${LOCAL_QUERY}" lists ${all.length} apps and windows, the check needs more than 2`);
    await withSetting(settings(), 'max-results', new GLib.Variant('u', 2), async () => {
        const cut = await localResults();
        assert(cut.length === 2, `max-results 2 lists ${cut.length}: ${cut.join(', ')}`);
    });
}

// Section 9.1: popup-width and list-rows apply the next time the popup opens: the box grows
// with the width, and the list's max-height fits exactly list-rows rows.
async function popupSizeSettings() {
    const [normalWidth, rowHeight] = await withOpenPopup(async (target) => {
        await searchFor(target, LOCAL_QUERY, LOCAL_ID);
        const row = rowFor(target, LOCAL_ID);
        await waitFor('the row to be laid out', () => row.has_allocation());
        return [boxWidth(), row.height];
    });
    assert(normalWidth > 0 && rowHeight > 0, `box ${normalWidth} px, row ${rowHeight} px at the defaults`);
    await withSetting(settings(), 'popup-width', new GLib.Variant('u', 60), () =>
        withSetting(settings(), 'list-rows', new GLib.Variant('u', 5), () =>
            withOpenPopup(() => {
                const width = boxWidth();
                assert(Math.abs(width - normalWidth * 1.5) <= 1, `popup-width 60 gives ${width} px, 40 gave ${normalWidth} px`);
                const maxHeight = findActor('kompas-results').get_theme_node().get_max_height();
                assert(Math.abs(maxHeight - 5 * rowHeight) <= 1, `list-rows 5 gives a max-height of ${maxHeight} px for rows of ${rowHeight} px`);
            }),
        ),
    );
}

function rightEdge(actor) {
    const extents = actor.get_transformed_extents();
    return extents.get_x() + extents.get_width();
}

// Section 5.2: while the list scrolls, the scroll bar sits beside the rows, not over them, with
// space between the two in both text directions. A direction set on the popup's root reaches it all.
// St keeps the bar as a child of the scroll view with no public getter (st-scroll-view.c).
async function scrollbarBesideRows() {
    await requireTestWindows();
    try {
        await withSetting(settings(), 'max-results', new GLib.Variant('u', 20), async () => {
            await withOpenPopup(async (target) => {
                await searchFor(target, LOCAL_QUERY, LOCAL_ID);
                const scroll = findActor('kompas-results');
                await waitFor('the list to scroll', () => scroll.vscrollbar_visible);
                const bar = scroll.get_children().find((child) => child instanceof St.ScrollBar && child.orientation === Clutter.Orientation.VERTICAL);
                assert(bar, 'the scroll view has no vertical scroll bar');
                const row = rowFor(target, target.resultIds[selectedRow()]);
                await waitFor('the bar and the row to be laid out', () => bar.has_allocation() && row.has_allocation() && bar.width > 0);
                const barLeft = bar.get_transformed_extents().get_x();
                assert(rightEdge(row) <= barLeft + 0.5, `the selected row ends at ${rightEdge(row)} px, under the bar at ${barLeft} px`);
                const trough = bar.get_first_child();
                const root = findActor('kompas-popup');
                const space = (rtl) => {
                    const [rows, handle] = [row, trough].map((actor) => actor.get_transformed_extents());
                    return rtl ? rows.get_x() - handle.get_x() - handle.get_width() : handle.get_x() - rows.get_x() - rows.get_width();
                };
                await waitFor('space before the scroll bar, left to right', () => space(false) >= 5);
                const direction = root.get_text_direction();
                root.set_text_direction(Clutter.TextDirection.RTL);
                try {
                    await waitFor('space after the scroll bar, right to left', () => space(true) >= 5);
                } finally {
                    root.set_text_direction(direction);
                }
            });
        });
    } finally {
        await windowCleanup();
    }
}

function callShell(connection, method, parameters, replyType) {
    return new Promise((resolve, reject) => {
        connection.call(
            PREFS_APP,
            '/org/gnome/Shell/Extensions',
            PREFS_APP,
            method,
            parameters,
            replyType === null ? null : new GLib.VariantType(replyType),
            Gio.DBusCallFlags.NONE,
            PREFS_LIMIT_MS,
            null,
            (source, result) => {
                try {
                    resolve(source.call_finish(result));
                } catch (error) {
                    reject(error);
                }
            },
        );
    });
}

// Section 9.2.
// NOTE: OpenExtensionPrefs in js/extensionsService.js (org.gnome.Shell.Extensions, tag 51.2)
// shows the window only after fillPreferencesWindow returned, and a failure replaces the
// title with "Extension Error" (js/extensionPrefsDialog.js).
function prefsWindow() {
    return withPrefsWindow(() => {});
}

// Opens Kompas's preferences, asserts that the window loaded, and closes it after `body`.
export async function withPrefsWindow(body) {
    const connection = Gio.DBus.session;
    await passDisplay(connection);
    await callShell(connection, 'OpenExtensionPrefs', new GLib.Variant('(ssa{sv})', [KOMPAS_UUID, '', {}]), null);
    await waitFor('the preferences window to map', () => prefsWindows().length > 0, PREFS_LIMIT_MS);
    const [window] = prefsWindows();
    try {
        await waitFor('the window title', () => (window.get_title() ?? '') !== '');
        assert(window.get_title() === KOMPAS_NAME, `the preferences window is titled "${window.get_title()}"`);
        await body(window);
    } finally {
        await closePrefsWindows();
    }
}

// Section 13.2: a stopped process stands in for one that hangs. The report says so, ending it
// takes its window along, and the next window opens in a new process.
async function prefsStuckProcess() {
    await withPrefsWindow(async () => {
        const pid = await prefsProcessId();
        assert(pid !== null, 'no preferences process');
        Gio.Subprocess.new(['kill', '-STOP', String(pid)], Gio.SubprocessFlags.NONE).wait_check(null);
        try {
            const report = await describePrefsProcess(1000);
            assert(report.startsWith(`pid ${pid}, State: T`) && report.includes('its main loop does not answer'), report);
        } finally {
            await endPrefsProcess();
        }
        const after = await describePrefsProcess();
        assert(after === `no process owns ${PREFS_APP}`, after);
    });
    await prefsWindow();
}

const CUSTOM_PATH = `/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/kompas-prefs/`;
const CUSTOM_NAME = 'Invented prefs shortcut';
const PORTAL_APP = 'local.kompas.PrefsApp';
const CLASH_UUID = 'kompas-clash@local';
const CLASH_NAME = 'Kompas clash fixture';
const WM_SCHEMA = 'org.gnome.desktop.wm.keybindings';
const WM_KEY = 'close';

// Section 9.2: the preferences window's conflict check, run in the shell process: its modules
// import Gio and GLib only (docs/architecture.md section 12.2), and ListExtensions answers on
// the shell's own bus name because the call is asynchronous.
async function prefsClash() {
    const kompasDir = kompas().dir.get_uri();
    const uuid = KOMPAS_UUID;
    const { prefsBindingSets } = await import(`${kompasDir}/prefs-bindings.js`);
    const { findClashLabels } = await import(`${kompasDir}/lib/shortcut-check.js`);
    const wm = new Gio.Settings({ schema_id: WM_SCHEMA });
    const wmAccelerator = wm.get_strv(WM_KEY)[0];
    const wmSummary = wm.settings_schema.get_key(WM_KEY).get_summary();
    assert(wmAccelerator && wmSummary, `${WM_SCHEMA} ${WM_KEY} has no accelerator or summary`);
    await withCustomShortcut(CUSTOM_PATH, CUSTOM_NAME, '<Mod4>slash', () =>
        withPortalShortcuts(PORTAL_APP, [['kompas-prefs', '<Super>slash']], async () => {
            try {
                await setFixtureState(CLASH_UUID, true);
                const reports = [];
                const labels = await findClashLabels(
                    ['<Super>slash', wmAccelerator],
                    prefsBindingSets(uuid, new Gio.Cancellable()),
                    (line) => reports.push(line),
                );
                assert(reports.length === 0, `the check reported: ${reports.join('; ')}`);
                for (const expected of [wmSummary, CUSTOM_NAME, CLASH_NAME, PORTAL_APP])
                    assert(labels.includes(expected), `"${expected}" is missing from [${labels.join(', ')}]`);
                const free = await findClashLabels(['<Control><Alt><Super>F12'], prefsBindingSets(uuid, new Gio.Cancellable()), () => {});
                assert(free.length === 0, `a free keystroke clashes with [${free.join(', ')}]`);
            } finally {
                await setFixtureState(CLASH_UUID, false);
            }
        }),
    );
}

// Runs `body` and returns the settings objects that Kompas's own code created in it, each with
// whether it was disposed. A count per schema, for the message of a failure.
async function watchedSettings(body) {
    const { _init: init, run_dispose: dispose } = Gio.Settings.prototype;
    const created = new Map();
    Gio.Settings.prototype._init = function (...args) {
        init.apply(this, args);
        if (new Error().stack.includes(`${KOMPAS_UUID}/`)) created.set(this, { schema: this.schema_id, disposed: false });
    };
    Gio.Settings.prototype.run_dispose = function () {
        if (created.has(this)) created.get(this).disposed = true;
        dispose.call(this);
    };
    try {
        await body();
    } finally {
        Gio.Settings.prototype._init = init;
        // An own property would hide the method of GObject.Object.
        delete Gio.Settings.prototype.run_dispose;
    }
    return [...created.values()];
}

function assertDisposed(created, schemas) {
    const seen = created.map(({ schema }) => schema);
    for (const schema of schemas) assert(seen.includes(schema), `no settings of ${schema} were created: ${seen.join(', ')}`);
    const left = created.filter(({ disposed }) => !disposed).map(({ schema }) => schema);
    assert(left.length === 0, `left to the garbage collector: ${left.join(', ')}`);
}

// Section 4.2: every settings object that Kompas creates while enabled is disposed once
// disable() ran, those of custom, portal and extension shortcuts and of a file search included.
async function settingsDisposed() {
    await setFixtureState(KOMPAS_UUID, false);
    const created = await watchedSettings(() =>
        withCustomShortcut(CUSTOM_PATH, CUSTOM_NAME, '<Mod4>F11', () =>
            withPortalShortcuts(PORTAL_APP, [['kompas-prefs', '<Super>F11']], async () => {
                await setFixtureState(KOMPAS_UUID, true);
                await setFixtureState(CLASH_UUID, true);
                await setFixtureState(CLASH_UUID, false);
                await withOpenPopup(async (target) => {
                    target.setQuery('kompas');
                    await waitFor('the providers to answer', () => !target.searching);
                });
                await setFixtureState(KOMPAS_UUID, false);
            }),
        ),
    );
    await setFixtureState(KOMPAS_UUID, true);
    assertDisposed(created, [
        'org.gnome.shell.extensions.kompas',
        'org.gnome.shell',
        'org.gnome.desktop.interface',
        'org.gnome.desktop.lockdown',
        'org.gnome.desktop.search-providers',
        'org.gnome.settings-daemon.plugins.media-keys.custom-keybinding',
        'org.gnome.settings-daemon.global-shortcuts.application',
        'org.freedesktop.Tracker3.Miner.Files',
    ]);
}

// Section 4.2: the shortcut check of the preferences, which reads each source afresh.
async function prefsCheckDisposed() {
    const { prefsBindingSets } = await import(`${kompas().dir.get_uri()}/prefs-bindings.js`);
    const created = await watchedSettings(() =>
        withCustomShortcut(CUSTOM_PATH, CUSTOM_NAME, '<Mod4>F11', () =>
            withPortalShortcuts(PORTAL_APP, [['kompas-prefs', '<Super>F11']], async () => {
                try {
                    await setFixtureState(CLASH_UUID, true);
                    const sets = prefsBindingSets(KOMPAS_UUID, new Gio.Cancellable());
                    sets.gnome();
                    sets.portal();
                    await sets.extensions();
                } finally {
                    await setFixtureState(CLASH_UUID, false);
                }
            }),
        ),
    );
    assertDisposed(created, [
        WM_SCHEMA,
        'org.gnome.settings-daemon.plugins.media-keys.custom-keybinding',
        'org.gnome.settings-daemon.global-shortcuts.application',
    ]);
}

export const settingsChecks = [
    ['text-scaling', textScaling],
    ['max-results', maxResults],
    ['popup-size-settings', popupSizeSettings],
    ['scrollbar-beside-rows', scrollbarBesideRows],
    ['prefs-clash', prefsClash],
    ['settings-disposed', settingsDisposed],
    ['prefs-check-disposed', prefsCheckDisposed],
    ['prefs-window', prefsWindow],
    ['prefs-stuck-process', prefsStuckProcess],
];
