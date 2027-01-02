// What the preferences tell a screen reader (docs/architecture.md section 9.2). The parts run
// in a Gtk client of its own, kompas-a11y-client.js, over settings held in memory. Every name
// and address here is invented.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { assert, kompas } from './helpers.js';

const CLIENT_LIMIT_MS = 30000;
const SHELL_LIBRARIES = '/usr/lib64/gnome-shell';

// Runs the client and returns what it printed.
function client() {
    const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE });
    const variables = {
        WAYLAND_DISPLAY: GLib.getenv('WAYLAND_DISPLAY'),
        GSK_RENDERER: 'cairo',
        // GTK's accessibility backend for tests, which keeps the states and relations.
        GTK_A11Y: 'test',
        // The preferences service imports GNOME Shell's own typelibs.
        GI_TYPELIB_PATH: `${SHELL_LIBRARIES}/girepository-1.0`,
        LD_LIBRARY_PATH: SHELL_LIBRARIES,
    };
    for (const [name, value] of Object.entries(variables)) launcher.setenv(name, value, true);
    const script = GLib.build_filenamev([GLib.get_user_data_dir(), 'kompas-a11y-client.js']);
    const process = launcher.spawnv(['gjs', '-m', script, kompas().dir.get_path()]);
    return new Promise((resolve, reject) => {
        const limit = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CLIENT_LIMIT_MS, () => {
            process.force_exit();
            reject(new Error('the accessibility client did not answer'));
            return GLib.SOURCE_REMOVE;
        });
        process.communicate_utf8_async(null, null, (_process, result) => {
            GLib.source_remove(limit);
            const [, output, errors] = process.communicate_utf8_finish(result);
            try {
                resolve(JSON.parse(output));
            } catch {
                reject(new Error(`the accessibility client printed no report: ${errors}`));
            }
        });
    });
}

const show = (value) => JSON.stringify(value);

// Section 9.2: what cannot be saved is read out and marked invalid, a remove button is named
// after its item, and each refused shortcut is read out.
async function prefsSpoken() {
    const { web, link, shortcuts, names } = await client();
    const why = 'Not saved: use an http or https address that holds %s once';
    assert(show(web.refused.heard) === show([why]) && web.refused.invalid, `a refused web address gives ${show(web.refused)}`);
    assert(show(web.again.heard) === show([why]), `applying it again gives ${show(web.again)}`);
    assert(web.saved.heard.length === 0 && !web.saved.invalid, `a saved web address gives ${show(web.saved)}`);
    assert(link.opened.heard.length === 0 && !link.opened.invalid, `a new link's form says ${show(link.opened)}`);
    assert(link.wrong.heard.length === 1 && link.wrong.invalid && link.wrong.message, `a wrong address gives ${show(link.wrong)}`);
    assert(link.stillWrong.heard.length === 0 && link.stillWrong.invalid, `typing on in it gives ${show(link.stillWrong)}`);
    assert(!link.right.invalid && !link.right.message, `a right address gives ${show(link.right)}`);
    const modifier = 'Add Super, Ctrl or Alt to this key';
    assert(show(shortcuts.toggle) === show([modifier, modifier]), `the shortcut dialog says ${show(shortcuts.toggle)}`);
    assert(show(shortcuts.hotkey) === show([modifier, modifier]), `the hotkey dialog says ${show(shortcuts.hotkey)}`);
    assert(show(names) === show(['Remove Zq First', 'Remove Zq $& Second']), `the remove buttons are ${show(names)}`);
}

export const prefsA11yChecks = [['prefs-spoken', prefsSpoken]];
