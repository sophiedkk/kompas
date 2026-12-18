// Checks for the settings of docs/architecture.md section 9: popup-scale, max-results and
// the preferences window. extension.js passes its helpers in, so this file adds checks
// without touching the others.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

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

function boxStyle(helpers) {
    const box = helpers.findActor('kompas-box');
    return { width: box.get_theme_node().get_width(), style: box.style ?? '' };
}

export function settingsChecks(helpers) {
    const { assert, waitFor, requirePopup, searchFor, settings } = helpers;

    async function openedBox(target) {
        target.open();
        await waitFor('the popup to open', () => target.isOpen);
        try {
            return boxStyle(helpers);
        } finally {
            target.close();
        }
    }

    // NOTE: docs/architecture.md section 5.2: the box is 40em wide, so its width follows the
    // inline font size that popup-scale sets.
    async function popupScale() {
        const target = requirePopup();
        const { width: normal } = await openedBox(target);
        assert(normal > 0, `kompas-box has no width at popup-scale 1.0: ${normal}`);
        await withSetting(settings(), 'popup-scale', new GLib.Variant('d', 1.5), async () => {
            const { width: larger, style } = await openedBox(target);
            assert(style.includes('font-size: 1.5em'), `kompas-box style is "${style}"`);
            assert(Math.abs(larger - normal * 1.5) <= 1, `kompas-box is ${larger} px at 1.5, ${normal} px at 1.0`);
        });
        const { width: restored } = await openedBox(target);
        assert(Math.abs(restored - normal) <= 0.5, `kompas-box is ${restored} px after the reset, ${normal} px before`);
    }

    function localIds(target) {
        return target.resultIds.filter((id) => !id.startsWith('provider:'));
    }

    async function localResults(target) {
        target.open();
        await waitFor('the popup to open', () => target.isOpen);
        try {
            await searchFor(target, LOCAL_QUERY, LOCAL_ID);
            return localIds(target);
        } finally {
            target.close();
        }
    }

    // Kompas reads max-results on each search, so a change applies to the next one.
    async function maxResults() {
        const target = requirePopup();
        const all = await localResults(target);
        assert(all.length > 2, `"${LOCAL_QUERY}" lists ${all.length} apps and windows, the check needs more than 2`);
        await withSetting(settings(), 'max-results', new GLib.Variant('u', 2), async () => {
            const cut = await localResults(target);
            assert(cut.length === 2, `max-results 2 lists ${cut.length}: ${cut.join(', ')}`);
        });
    }

    return [
        ['popup-scale', popupScale],
        ['max-results', maxResults],
        ['prefs-clash', () => prefsClash(helpers)],
        ['prefs-window', () => prefsWindow(helpers)],
    ];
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

// NOTE: OpenExtensionPrefs in js/extensionsService.js (org.gnome.Shell.Extensions, tag 51.2)
// shows the window only after fillPreferencesWindow returned, and a failure replaces the
// title with "Extension Error" (js/extensionPrefsDialog.js).
async function prefsWindow({ assert, waitFor, uuid }) {
    const connection = Gio.DBus.session;
    await passDisplay(connection);
    await callShell(connection, 'OpenExtensionPrefs', new GLib.Variant('(ssa{sv})', [uuid, '', {}]), null);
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

// The preferences window's conflict check, run in the shell process: its modules import Gio
// and GLib only (docs/architecture.md section 12.2), and ListExtensions answers on the
// shell's own bus name because the call is asynchronous.
async function prefsClash({ assert, kompasDir, setFixtureState, uuid }) {
    const { prefsBindingSets } = await import(`${kompasDir()}/prefs-bindings.js`);
    const { findClashLabels } = await import(`${kompasDir()}/lib/shortcut-check.js`);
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
