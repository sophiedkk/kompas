// Checks for the settings of docs/architecture.md section 9 (max-results, the popup's size and
// the preferences window) and for the popup following the system text size (section 5.2).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {
    KOMPAS_UUID,
    assert,
    findActor,
    kompas,
    requireTestWindows,
    rowFor,
    searchFor,
    selectedRow,
    setFixtureState,
    settings,
    waitFor,
    windowCleanup,
    withOpenPopup,
} from './helpers.js';

const KOMPAS_NAME = 'Kompas';
const PREFS_APP = 'org.gnome.Shell.Extensions';
// The preferences process starts gjs, Gtk and libadwaita, like the window client.
const PREFS_LIMIT_MS = 30000;
const LOCAL_QUERY = 'Kompas';
const LOCAL_ID = 'kompas-test-app.desktop';

async function withSetting(settings, key, value, body) {
    const old = settings.get_value(key);
    settings.set_value(key, value);
    try {
        await body();
    } finally {
        settings.set_value(key, old);
    }
}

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
        return target.resultIds.filter((id) => !id.startsWith('provider:'));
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

// Section 5.2: while the list scrolls, the scroll bar sits beside the rows, not over them.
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
            });
        });
    } finally {
        await windowCleanup();
    }
}

function prefsWindows() {
    return global
        .get_window_actors()
        .map((actor) => actor.meta_window)
        .filter((window) => window.get_gtk_application_id() === PREFS_APP || window.get_wm_class() === PREFS_APP);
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

// The activated preferences service needs the compositor's display, which a desktop
// session passes to the bus; the harness has no session manager, so the check does.
function passDisplay(connection) {
    const names = ['WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR'];
    const environment = {};
    for (const name of names) {
        const value = GLib.getenv(name);
        if (value !== null) environment[name] = value;
    }
    return new Promise((resolve, reject) => {
        connection.call(
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'UpdateActivationEnvironment',
            new GLib.Variant('(a{ss})', [environment]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (source, result) => {
                try {
                    source.call_finish(result);
                    resolve();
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
async function prefsWindow() {
    const connection = Gio.DBus.session;
    await passDisplay(connection);
    await callShell(connection, 'OpenExtensionPrefs', new GLib.Variant('(ssa{sv})', [KOMPAS_UUID, '', {}]), null);
    await waitFor('the preferences window to map', () => prefsWindows().length > 0, PREFS_LIMIT_MS);
    const [window] = prefsWindows();
    try {
        await waitFor('the window title', () => (window.get_title() ?? '') !== '');
        assert(window.get_title() === KOMPAS_NAME, `the preferences window is titled "${window.get_title()}"`);
    } finally {
        window.delete(global.display.get_current_time_roundtrip());
        await waitFor('the preferences window to close', () => prefsWindows().length === 0, PREFS_LIMIT_MS);
    }
}

const MEDIA_KEYS = 'org.gnome.settings-daemon.plugins.media-keys';
const CUSTOM_PATH = `/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/kompas-prefs/`;
const CUSTOM_NAME = 'Invented prefs shortcut';
const PORTAL_SCHEMA = 'org.gnome.settings-daemon.global-shortcuts';
const PORTAL_APP = 'local.kompas.PrefsApp';
const PORTAL_PATH = `/org/gnome/settings-daemon/global-shortcuts/${PORTAL_APP}/`;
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
    const mediaKeys = new Gio.Settings({ schema_id: MEDIA_KEYS });
    const custom = new Gio.Settings({ schema_id: `${MEDIA_KEYS}.custom-keybinding`, path: CUSTOM_PATH });
    const list = mediaKeys.get_strv('custom-keybindings');
    const portalList = new Gio.Settings({ schema_id: PORTAL_SCHEMA });
    const portalApp = new Gio.Settings({ schema_id: `${PORTAL_SCHEMA}.application`, path: PORTAL_PATH });
    const apps = portalList.get_strv('applications');
    try {
        custom.set_string('name', CUSTOM_NAME);
        custom.set_string('command', 'true');
        custom.set_string('binding', '<Mod4>slash');
        mediaKeys.set_strv('custom-keybindings', [...list, CUSTOM_PATH]);
        portalApp.set_value(
            'shortcuts',
            new GLib.Variant('a(sa{sv})', [
                ['kompas-prefs', { description: new GLib.Variant('s', 'Invented'), shortcuts: new GLib.Variant('as', ['<Super>slash']) }],
            ]),
        );
        portalList.set_strv('applications', [...apps, PORTAL_APP]);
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
        mediaKeys.set_strv('custom-keybindings', list);
        for (const key of ['name', 'command', 'binding']) custom.reset(key);
        portalList.set_strv('applications', apps);
        portalApp.reset('shortcuts');
    }
}

export const settingsChecks = [
    ['text-scaling', textScaling],
    ['max-results', maxResults],
    ['popup-size-settings', popupSizeSettings],
    ['scrollbar-beside-rows', scrollbarBesideRows],
    ['prefs-clash', prefsClash],
    ['prefs-window', prefsWindow],
];
