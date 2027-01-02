// Checks for the notification of the first run (docs/architecture.md section 4.8). The harness
// sets welcome-shown, so each check makes a first install of its own.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import { setColorScheme } from './color-helpers.js';
import {
    HISTORY_PATH,
    KOMPAS_UUID,
    TOGGLE_KEY,
    assert,
    idle,
    kompas,
    moveToCentre,
    movePointer,
    popup,
    settings,
    sendButton,
    setFixtureState,
    waitFor,
    withPointer,
} from './helpers.js';
import { PREFS_LIMIT_MS, closePrefsWindows, passDisplay, prefsWindows } from './prefs-helpers.js';
import { saveScreenshot, setAnimations } from './screenshot-helpers.js';
import { withCustomShortcut, withPortalShortcuts } from './shortcut-helpers.js';
import { requireTestWindows, windowCleanup } from './window-helpers.js';

const SHOWN_KEY = 'welcome-shown';
const TITLE = 'Kompas Is Ready';
const NEW_SHORTCUT = 'Kompas Has a New Shortcut';
const OPEN = 'Press Super+K to open it';
const SHARED = 'Another shortcut also uses Super+K. Choose a different one in the settings';
const CHOOSE = 'Choose a shortcut in the settings to open it';

function source() {
    return Main.messageTray.getSources().find((entry) => entry.title === 'Kompas') ?? null;
}

async function enable() {
    assert(Main.extensionManager.enableExtension(KOMPAS_UUID), 'enableExtension refused the uuid');
    await waitFor('Kompas to become active', () => kompas().state === ExtensionState.ACTIVE);
}

async function disable() {
    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
    await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
}

function userValues(target) {
    return target.settings_schema.list_keys().map((key) => [key, target.get_user_value(key)]);
}

function putBack(target, values) {
    for (const [key, value] of values) {
        if (value === null) target.reset(key);
        else target.set_value(key, value);
    }
}

// The tray shows one banner at a time, and the headless shell starts with one of its own
// about the screen lock, so that one goes first.
async function clearTray() {
    for (const other of Main.messageTray.getSources()) other.destroy(MessageTray.NotificationDestroyedReason.DISMISSED);
    await waitFor('the tray to be empty', () => Main.messageTray._banner === null);
}

// Runs `body` with Kompas disabled as right after an install: every key at its default and no
// pick history. `body` enables Kompas. The settings and the history come back afterwards.
async function withFirstInstall(body) {
    const saved = settings();
    const file = Gio.File.new_for_path(HISTORY_PATH);
    const aside = Gio.File.new_for_path(`${HISTORY_PATH}.welcome`);
    const had = file.query_exists(null);
    await disable();
    await clearTray();
    const values = userValues(saved);
    try {
        for (const [key] of values) saved.reset(key);
        if (had) file.move(aside, Gio.FileCopyFlags.OVERWRITE, null, null);
        await body(saved);
    } finally {
        if (kompas().state === ExtensionState.ACTIVE) await disable();
        putBack(saved, values);
        if (had) aside.move(file, Gio.FileCopyFlags.OVERWRITE, null, null);
        else if (file.query_exists(null)) file.delete(null);
        await enable();
    }
}

async function waitForNotification() {
    await waitFor('the welcome notification', () => source()?.notifications.length === 1);
    return source().notifications[0];
}

// Waits for the read of the pick history to end: Kompas sets the key before it shows anything.
async function waitForDecision() {
    await waitFor(`${SHOWN_KEY} to be set`, () => settings().get_boolean(SHOWN_KEY));
}

async function expectBody(body, title = TITLE) {
    const notification = await waitForNotification();
    assert(notification.title === title, `the title is "${notification.title}"`);
    assert(notification.body === body, `the text is "${notification.body}", expected "${body}"`);
    return notification;
}

// Reads a file through GIO, as Kompas reads the history, so its earlier read has ended.
async function afterRead() {
    await new Promise((resolve) => {
        Gio.File.new_for_path(HISTORY_PATH).load_contents_async(null, () => resolve());
    });
    await idle();
}

// Section 4.8: one notification of normal urgency names the shortcut and offers the settings.
// A restart, as after a screen lock or an update, brings no second one.
async function welcomeOnce() {
    await withFirstInstall(async () => {
        await enable();
        const notification = await expectBody(OPEN);
        assert(notification.urgency === MessageTray.Urgency.NORMAL, `urgency ${notification.urgency}`);
        const actions = notification.actions.map((action) => action.label).join(', ');
        assert(actions === 'Settings', `the buttons are "${actions}"`);
        assert(settings().get_boolean(SHOWN_KEY), `${SHOWN_KEY} is not set`);
        await disable();
        await enable();
        await afterRead();
        assert(source() === null, 'a second notification after disable and enable');
    });
}

function writeHistory() {
    GLib.mkdir_with_parents(GLib.path_get_dirname(HISTORY_PATH), 0o700);
    GLib.file_set_contents(HISTORY_PATH, '{"version": 1, "entries": []}');
}

// Section 4.8: a pick history tells that Kompas ran before, and then the text is about the new
// default, once.
async function welcomeNewDefaultWithHistory() {
    await withFirstInstall(async () => {
        writeHistory();
        await enable();
        await expectBody(OPEN, NEW_SHORTCUT);
        await disable();
        await enable();
        await afterRead();
        assert(source() === null, 'a second notification after disable and enable');
    });
}

// Section 4.8: someone who chose a shortcut keeps it and hears nothing.
async function welcomeNotWithOwnShortcut() {
    await withFirstInstall(async (target) => {
        writeHistory();
        target.set_strv(TOGGLE_KEY, ['<Super>slash']);
        await enable();
        await waitForDecision();
        assert(source() === null, 'a notification although the shortcut was chosen');
    });
}

// Section 4.8: so does a setting with a value of its own.
async function welcomeNewDefaultWithSetting() {
    await withFirstInstall(async (target) => {
        target.set_uint('popup-width', 55);
        await enable();
        await expectBody(OPEN, NEW_SHORTCUT);
    });
}

// Section 4.8: a shortcut that another one uses is said to be shared (section 5.4).
async function welcomeSharedShortcut() {
    await withFirstInstall(async () => {
        await withCustomShortcut(
            '/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/kompas-welcome/',
            'Invented shortcut',
            '<Super>k',
            async () => {
                await enable();
                await expectBody(SHARED);
            },
        );
    });
}

// Section 5.4: an extension that holds the keystroke in its settings counts, and one whose
// schema cannot be read changes nothing.
async function welcomeSharedWithExtension() {
    const fixtures = ['kompas-unreadable@local', 'kompas-clash@local'];
    await withFirstInstall(async () => {
        try {
            for (const uuid of fixtures) await setFixtureState(uuid, true);
            await enable();
            await expectBody(SHARED);
        } finally {
            for (const uuid of fixtures)
                if (Main.extensionManager.lookup(uuid)?.state === ExtensionState.ACTIVE) await setFixtureState(uuid, false);
        }
    });
}

// Section 5.4: so does a shortcut that the user approved for an app.
async function welcomeSharedWithApp() {
    await withFirstInstall(() =>
        withPortalShortcuts('local.kompas.WelcomeApp', [['kompas-welcome', '<Mod4>k']], async () => {
            await enable();
            await expectBody(SHARED);
        }),
    );
}

// Section 4.8: disable() during the check ends it, before the key is set. It runs right after
// the call, because the answer can come before a wait looks again.
async function welcomeDisableDuringCheck() {
    await withFirstInstall(async (target) => {
        const call = Gio.DBus.session.constructor.prototype.call;
        let disabled = false;
        Gio.DBus.session.call = function (...args) {
            call.apply(this, args);
            if (args[3] !== 'ListExtensions') return;
            kompas().stateObj.disable();
            disabled = true;
        };
        try {
            kompas().stateObj.enable();
            await waitFor('the check to ask for the extensions', () => disabled);
        } finally {
            delete Gio.DBus.session.call;
        }
        await afterRead();
        assert(!target.get_boolean(SHOWN_KEY), `${SHOWN_KEY} is set after disable`);
        assert(source() === null, 'a notification after disable');
    });
}

function compileSchemas() {
    const dir = kompas().dir.get_child('schemas').get_path();
    Gio.Subprocess.new(['glib-compile-schemas', '--strict', dir], Gio.SubprocessFlags.NONE).wait_check(null);
}

// A vendor override changes the default without giving the key a value of its own, and
// getSettings() reads the compiled schemas anew on each enable (sharedInternals.js, 51.2).
async function withDefaultShortcut(value, body) {
    const override = kompas().dir.get_child('schemas').get_child('90_welcome.gschema.override');
    override.replace_contents(
        new TextEncoder().encode(`[org.gnome.shell.extensions.kompas]\n${TOGGLE_KEY}=${value}\n`),
        null,
        false,
        Gio.FileCreateFlags.NONE,
        null,
    );
    try {
        compileSchemas();
        await body();
    } finally {
        override.delete(null);
        compileSchemas();
    }
}

// Section 4.8: the text names the shortcut that is set, whatever it is.
async function welcomeNamesSetShortcut() {
    await withDefaultShortcut("['<Super>slash']", () =>
        withFirstInstall(async () => {
            await enable();
            await expectBody('Press Super+/ to open it');
        }),
    );
}

// Section 4.8: a default without a shortcut asks the user to choose one.
async function welcomeNoShortcut() {
    await withDefaultShortcut('@as []', () =>
        withFirstInstall(async () => {
            await enable();
            await expectBody(CHOOSE);
        }),
    );
}

// Section 5.4: Mutter refuses a name that is registered already, here by the check.
async function welcomeRefusedShortcut() {
    await withFirstInstall(async (target) => {
        const action = Main.wm.addKeybinding(TOGGLE_KEY, target, Meta.KeyBindingFlags.NONE, Shell.ActionMode.NONE, () => {});
        assert(action !== Meta.KeyBindingAction.NONE, `the check could not take ${TOGGLE_KEY}`);
        try {
            await enable();
            await expectBody(CHOOSE);
        } finally {
            Main.wm.removeKeybinding(TOGGLE_KEY);
        }
    });
}

// The banner once it stands still.
async function waitForBanner() {
    const tray = Main.messageTray;
    await waitFor(
        'the banner to show',
        () => tray._banner?.notification === source()?.notifications[0] && tray._notificationState === MessageTray.State.SHOWN,
    );
    return tray._banner;
}

// A banner of normal urgency shows its buttons once the pointer expands it. One that popped up
// under the pointer expands only after the pointer left and came back (_onNotificationHoverChanged
// in js/ui/messageTray.js, tag 51.2), so the pointer does that every time.
async function expandBanner(pointer) {
    const banner = await waitForBanner();
    await moveToCentre(pointer, banner);
    await movePointer(pointer, 20, global.stage.height - 20);
    await moveToCentre(pointer, banner);
    await waitFor('the banner to expand', () => banner.expanded && banner._actionBin.scale_y === 1);
    return banner;
}

function press(pointer) {
    sendButton(pointer, Clutter.ButtonState.PRESSED);
    sendButton(pointer, Clutter.ButtonState.RELEASED);
}

// The title is not reactive, so the banner is what takes a click there.
async function clickTitle(pointer, banner) {
    const extents = banner.titleLabel.get_transformed_extents();
    const x = Math.floor(extents.get_x() + extents.get_width() / 2);
    const y = Math.floor(extents.get_y() + extents.get_height() / 2);
    await movePointer(pointer, x, y);
    await waitFor('the banner to be under the pointer', () => global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y) === banner);
    press(pointer);
}

function buttonLabelled(root, label) {
    if (root instanceof St.Button && root.label === label) return root;
    for (const child of root.get_children()) {
        const found = buttonLabelled(child, label);
        if (found) return found;
    }
    return null;
}

// Section 4.8: a click on the notification opens the popup.
async function clickOpensPopup() {
    await withFirstInstall(async () => {
        await enable();
        await expectBody(OPEN);
        await withPointer(async (pointer) => {
            const banner = await expandBanner(pointer);
            // The middle of the expanded banner may be its button, so the click takes the title.
            await clickTitle(pointer, banner);
            await waitFor('the popup to open', () => popup().isOpen);
        });
        await waitFor('the overview to hide behind the popup', () => !Main.overview.visible);
        assert(popup().isOpen, 'the popup closed as the overview hid');
        assert(source() === null, 'the notification stays after the click');
        popup().close();
    });
}

// Section 4.8: a click first hides the overview, and the popup stays. With windows open, the
// overview takes the key focus as it finishes hiding.
async function welcomeClickFromOverview() {
    await requireTestWindows();
    Main.overview.show();
    try {
        await waitFor('the overview to show', () => Main.overview.visible && !Main.overview.animationInProgress);
        await clickOpensPopup();
    } finally {
        Main.overview.hide();
        await waitFor('the overview to hide', () => !Main.overview.visible);
        await windowCleanup();
    }
}

// Section 4.8: disable() removes the idle callback that a click left.
async function welcomeDisableWhileLeaving() {
    await withFirstInstall(async () => {
        await enable();
        const notification = await waitForNotification();
        const extension = kompas().stateObj;
        Main.overview.show();
        try {
            await waitFor('the overview to show', () => Main.overview.visible && !Main.overview.animationInProgress);
            notification.activate();
            extension.disable();
            extension.enable();
            await waitFor('the overview to hide', () => !Main.overview.visible);
            await idle();
            assert(!popup().isOpen, 'the popup opened after disable');
        } finally {
            Main.overview.hide();
            await waitFor('the overview to hide', () => !Main.overview.visible);
        }
    });
}

// Section 4.8: the button Settings opens the preferences.
async function welcomeSettingsButton() {
    await passDisplay(Gio.DBus.session);
    await withFirstInstall(async () => {
        await enable();
        await expectBody(OPEN);
        try {
            await withPointer(async (pointer) => {
                const banner = await expandBanner(pointer);
                await moveToCentre(pointer, buttonLabelled(banner, 'Settings'));
                press(pointer);
                await waitFor('the preferences window to map', () => prefsWindows().length > 0, PREFS_LIMIT_MS);
            });
            assert(!popup().isOpen, 'the button opened the popup as well');
        } finally {
            await closePrefsWindows();
        }
    });
}

// Section 4.2: disable() takes the notification and its banner away.
async function welcomeDisableWhileShown() {
    await withFirstInstall(async () => {
        await enable();
        await waitForNotification();
        await waitForBanner();
        await disable();
        assert(source() === null, 'the source stays after disable');
        await waitFor('the banner to go', () => Main.messageTray._banner === null);
    });
}

// Section 4.8: disable() before the read of the history ends changes nothing. Both calls run
// in one tick, which the extension manager cannot do.
async function welcomeDisableBeforeRead() {
    await withFirstInstall(async (target) => {
        const extension = kompas().stateObj;
        extension.enable();
        extension.disable();
        await afterRead();
        assert(!target.get_boolean(SHOWN_KEY), `${SHOWN_KEY} is set after disable`);
        assert(source() === null, 'a notification after disable');
    });
}

// Section 4.4: disable() removes the idle that a click left, so a Kompas enabled again in the
// same tick stays closed.
async function welcomeDisableAfterClick() {
    await withFirstInstall(async () => {
        await enable();
        const notification = await waitForNotification();
        const extension = kompas().stateObj;
        notification.activate();
        extension.disable();
        extension.enable();
        await idle();
        assert(!popup().isOpen, 'the popup opened after disable');
    });
}

// Section 13.2: the banner in the dark and the light style, in the session's language.
async function welcomeScreenshots() {
    await setAnimations(false);
    try {
        await withFirstInstall(async () => {
            await enable();
            await waitForNotification();
            await withPointer(async (pointer) => {
                const banner = await expandBanner(pointer);
                for (const [scheme, name] of [
                    ['default', 'welcome-dark'],
                    ['prefer-light', 'welcome-light'],
                ]) {
                    await setColorScheme(scheme);
                    await waitFor('the banner to be laid out', () => banner.has_allocation());
                    await saveScreenshot(banner, name);
                }
            });
        });
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
    }
}

export const welcomeChecks = [
    ['welcome-once', welcomeOnce],
    ['welcome-new-default-with-history', welcomeNewDefaultWithHistory],
    ['welcome-new-default-with-setting', welcomeNewDefaultWithSetting],
    ['welcome-not-with-own-shortcut', welcomeNotWithOwnShortcut],
    ['welcome-shared-shortcut', welcomeSharedShortcut],
    ['welcome-shared-with-extension', welcomeSharedWithExtension],
    ['welcome-shared-with-app', welcomeSharedWithApp],
    ['welcome-disable-during-check', welcomeDisableDuringCheck],
    ['welcome-names-set-shortcut', welcomeNamesSetShortcut],
    ['welcome-no-shortcut', welcomeNoShortcut],
    ['welcome-refused-shortcut', welcomeRefusedShortcut],
    ['welcome-click-opens', clickOpensPopup],
    ['welcome-click-from-overview', welcomeClickFromOverview],
    ['welcome-settings-button', welcomeSettingsButton],
    ['welcome-disable-while-shown', welcomeDisableWhileShown],
    ['welcome-disable-before-read', welcomeDisableBeforeRead],
    ['welcome-disable-after-click', welcomeDisableAfterClick],
    ['welcome-disable-while-leaving', welcomeDisableWhileLeaving],
    ...(GLib.getenv('KOMPAS_TEST_SCREENSHOTS') ? [['welcome-screenshots', welcomeScreenshots]] : []),
];
