// A line of a script's output (docs/architecture.md section 10.15), against the stand-ins of
// fake-systemd.js. Every name and text here is invented.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    KOMPAS_UUID,
    assert,
    kompas,
    logLines,
    requireTestWindows,
    waitFor,
    waitForState,
    withOpenPopup,
    withOsd,
    withSetting,
} from './helpers.js';
import { copiesPath, copyFolders, startSystemd, withStandIn } from './fake-systemd.js';
import { text, withApproved, withScriptFolder, writeScript } from './script-checks.js';
import { MARK, withRunnable, withScriptHotkey } from './script-run-checks.js';

const ICON = 'utilities-terminal-symbolic';
const FAILED = 'The script failed';
const TOO_MANY = 'Wait for another script to finish';
const NAME = `zqshows-${MARK}.sh`;
const TITLE = 'Zqshows <b>Title</b>';
const SHOWS = text(`# kompas.title: ${TITLE}`, '# kompas.output: message', 'true');

// The sh that prints `output` as the stand-in's output, through a file so nothing is quoted.
function printing(output, status = 0) {
    const path = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-script-output']);
    GLib.file_set_contents(path, output);
    return `cat -- "${path}"\nexit ${status}`;
}

function sources() {
    return Main.messageTray.getSources().filter((source) => source.title === 'Kompas');
}

function notifications() {
    return sources().flatMap((source) => source.notifications);
}

function banner() {
    return Main.messageTray._banner;
}

// Hides the banner, which destroys a transient notification and with it the source.
async function dismiss() {
    await waitFor('the message to go', () => {
        if (Main.messageTray._notification !== null) Main.messageTray._expireNotification();
        return sources().length === 0 && Main.messageTray._notification === null;
    });
}

// Runs the script by its hotkey with the stand-in doing `behaviour`, and `body` afterwards.
async function withShown(behaviour, body) {
    await withRunnable({ name: NAME, contents: SHOWS, behaviour }, async (parts) => {
        try {
            await withScriptHotkey(NAME, (press) => body({ ...parts, press }));
        } finally {
            for (const source of sources()) source.destroy();
            await dismiss();
        }
    });
}

// The one notification with the body `body`, once its banner shows.
async function shown(body) {
    await waitFor(`the message "${body}"`, () => {
        const [notification] = notifications();
        return notification?.body === body && Main.messageTray._notification === notification && banner() !== null;
    });
    assert(notifications().length === 1, `${notifications().length} messages`);
    return notifications()[0];
}

// Whether the process of a recorded call still runs.
function runs(pid) {
    return GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS);
}

// Section 10.15: the first line with content shows under the script's title from a source named
// Kompas, cleaned and cut at 200 characters, with markup as text, and is not kept.
async function scriptOutputShows() {
    const line = `<b>bold</b> & a‮b ${MARK} ${'x'.repeat(250)}`;
    const cleaned = Array.from(line.replace('‮', '')).slice(0, 200).join('');
    const before = logLines(MARK);
    await withShown(printing(`\n  \n\t${line}\nsecond line\n`), async ({ press, standIn }) => {
        press();
        const notification = await shown(cleaned);
        const [source] = sources();
        assert(source.notifications[0] === notification && source.title === 'Kompas', 'the source is not Kompas');
        assert(notification.title === TITLE && !notification.useBodyMarkup, `the title is ${notification.title}`);
        assert(notification.isTransient && notification.forFeedback, 'the message is kept or held back');
        assert(banner().titleLabel.clutter_text.get_text() === TITLE, 'the title does not show as text');
        assert(banner()._bodyLabel.clutter_text.get_text() === cleaned, `the banner shows ${banner()._bodyLabel.clutter_text.get_text()}`);
        const [{ args }] = standIn.calls();
        const expected = ['--wait', '--pipe', '--property=KillMode=control-group', '--property=RuntimeMaxSec=30', '--property=TimeoutStopSec=5', '--'];
        const from = args.indexOf('--wait');
        assert(args.slice(from, from + expected.length).join() === expected.join(), args.join(' '));
        assert(!args.some((arg) => arg.startsWith('--property=Standard')), args.join(' '));
        await dismiss();
        assert(logLines(MARK) === before && logLines('Zqshows') === 0, 'a log line names the script or its output');
    });
}

// Section 10.15: it shows in Do Not Disturb and over a full screen window.
async function scriptOutputHeldBack() {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.notifications' });
    const { alpha } = await requireTestWindows();
    await withSetting(settings, 'show-banners', new GLib.Variant('b', false), () =>
        withShown(printing('Zqline invented'), async ({ press }) => {
            alpha.activate(global.get_current_time());
            alpha.make_fullscreen();
            try {
                await waitFor('the window to fill the screen', () => Main.layoutManager.primaryMonitor.inFullscreen);
                press();
                await shown('Zqline invented');
                await waitFor('the banner to be on screen', () => Main.messageTray.visible && banner().mapped);
            } finally {
                alpha.unmake_fullscreen();
                await waitFor('the window to leave full screen', () => !Main.layoutManager.primaryMonitor.inFullscreen);
            }
        }),
    );
}

// Section 10.15: output with no content shows nothing.
async function scriptOutputEmpty() {
    await withShown(printing('\n \n\t\n'), async ({ press, standIn }) => {
        press();
        await waitFor('the run to end', () => standIn.calls().length === 1 && !runs(standIn.calls()[0].pid));
        // The next run is refused until Kompas saw this one end.
        standIn.behave(printing('Zqsecond'));
        await waitFor('a second run', () => {
            if (standIn.calls().length === 1) press();
            return standIn.calls().length === 2;
        });
        await shown('Zqsecond');
    });
}

// Section 10.15: a nonzero exit and a failed start show "The script failed" and none of the
// output, and the copy goes.
async function scriptOutputFails() {
    await withShown(printing('Zqsecret output\n', 3), async ({ press }) => {
        press();
        const notification = await shown(FAILED);
        assert(notification.title === TITLE, `the title is ${notification.title}`);
        await waitFor('the copy to go', () => copyFolders().length === 0);
        assert(logLines('Zqsecret') === 0, 'the log holds the output');
    });
}

// Section 10.15: past 64 KiB Kompas stops the unit and ends systemd-run, while the shell goes
// on; 64 KiB exactly is no passed limit.
async function scriptOutputTooMuch() {
    await withShown('exec yes zqflood', async ({ press, standIn, fake }) => {
        press();
        await waitFor('the start', () => standIn.calls().length === 1);
        await withOpenPopup(async (target) => assert(target.isOpen, 'the popup did not open'));
        await shown(FAILED);
        const [{ pid, args }] = standIn.calls();
        await waitFor('systemd-run to end', () => !runs(pid));
        const unit = args.find((arg) => arg.startsWith('--unit=')).slice('--unit='.length);
        await waitFor('StopUnit', () => fake.stops.length === 1);
        assert(fake.stops[0].unit === unit && fake.stops[0].mode === 'replace', JSON.stringify(fake.stops));
        await dismiss();
        standIn.behave(printing(`zqfits${'\n'.repeat(64 * 1024 - 'zqfits'.length)}`));
        press();
        await shown('zqfits');
        assert(fake.stops.length === 1, 'output of 64 KiB was stopped');
    });
}

// Section 10.15: a read of the output that fails stops the unit, so nothing writes on unread.
async function scriptOutputReadFails() {
    await withShown('exec sleep 600', async ({ press, standIn, fake }) => {
        const prototype = Gio.InputStream.prototype;
        const original = prototype.read_bytes_async;
        prototype.read_bytes_async = function (count, priority, cancellable, callback) {
            // The script's own file is read before the output, and its read passes.
            if (this instanceof Gio.FileInputStream) return original.call(this, count, priority, cancellable, callback);
            const cancelled = new Gio.Cancellable();
            cancelled.cancel();
            return original.call(this, count, priority, cancelled, callback);
        };
        try {
            await withOsd(FAILED, ICON, press);
            await waitFor('StopUnit', () => fake.stops.length === 1);
            // The stand-in may not have recorded its call when it was ended.
            await waitFor('no message of output', () => notifications().length === 0);
        } finally {
            prototype.read_bytes_async = original;
        }
        for (const { pid } of standIn.calls()) await waitFor('systemd-run to end', () => !runs(pid));
    });
}

// Section 10.15: disable() stops the unit, ends systemd-run and destroys the source, and no
// message shows after it.
async function scriptOutputDisabled() {
    await withShown(printing('Zqfirst'), async ({ press, standIn, fake }) => {
        press();
        await shown('Zqfirst');
        standIn.behave('exec sleep 600');
        press();
        await waitFor('the second start', () => standIn.calls().length === 2);
        const call = standIn.calls().find(({ pid }) => runs(pid));
        assert(call, 'the second systemd-run does not run');
        try {
            assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
            await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
            await waitFor('systemd-run to end', () => !runs(call.pid));
            await waitFor('StopUnit', () => fake.stops.length === 1);
            assert(call.args.includes(`--unit=${fake.stops[0].unit}`), JSON.stringify(fake.stops));
            assert(sources().length === 0, 'the source stayed, or a message showed after disable()');
        } finally {
            Main.extensionManager.enableExtension(KOMPAS_UUID);
            await waitForState('active again', ExtensionState.ACTIVE);
        }
    });
}

// Section 10.15: at most four scripts that show output run at once.
async function scriptOutputFour() {
    const names = [1, 2, 3, 4, 5].map((number) => `zqfour-${number}.sh`);
    await withScriptFolder(() =>
        withStandIn('exec sleep 600', async (standIn) => {
            const fake = await startSystemd();
            const approved = Object.fromEntries(names.map((name) => [name, SHOWS]));
            try {
                await withApproved(approved, async () => {
                    for (const name of names) writeScript(name, SHOWS);
                    for (const [index, name] of names.slice(0, 4).entries()) {
                        await withScriptHotkey(name, async (press) => {
                            press();
                            await waitFor(`start ${index + 1}`, () => standIn.calls().length === index + 1);
                        });
                    }
                    await withScriptHotkey(names[4], (press) => withOsd(TOO_MANY, ICON, press));
                    assert(standIn.calls().length === 4 && copyFolders().length === 4, 'a fifth script started');
                    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
                    await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
                    await waitFor('four stops', () => fake.stops.length === 4);
                    await waitFor('every systemd-run to end', () => !standIn.calls().some(({ pid }) => runs(pid)));
                    Main.extensionManager.enableExtension(KOMPAS_UUID);
                    await waitForState('active again', ExtensionState.ACTIVE);
                });
            } finally {
                for (const { pid } of standIn.calls()) if (runs(pid)) GLib.spawn_command_line_sync(`kill ${pid}`);
                fake.stop();
                assert(copiesPath().includes('kompas-test.'), 'XDG_RUNTIME_DIR is not the throwaway folder');
            }
        }),
    );
}

export const scriptOutputChecks = [
    ['script-output-shows', scriptOutputShows],
    ['script-output-held-back', scriptOutputHeldBack],
    ['script-output-empty', scriptOutputEmpty],
    ['script-output-fails', scriptOutputFails],
    ['script-output-too-much', scriptOutputTooMuch],
    ['script-output-read-fails', scriptOutputReadFails],
    ['script-output-disabled', scriptOutputDisabled],
    ['script-output-four', scriptOutputFour],
];
