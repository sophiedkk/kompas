// The preferences process of the throwaway session: what it does after a failed check, and its end.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { waitFor } from './helpers.js';
import { PREFS_APP, PREFS_LIMIT_MS, prefsWindows } from './prefs-helpers.js';

// Every call goes to a process that runs: none of them may start one.
function ask(name, path, iface, method, parameters, limitMs) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(name, path, iface, method, parameters, null, Gio.DBusCallFlags.NO_AUTO_START, limitMs, null, (connection, result) => {
            try {
                resolve(connection.call_finish(result).recursiveUnpack());
            } catch (error) {
                reject(error);
            }
        });
    });
}

export async function prefsProcessId() {
    const [owned] = await ask('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner', new GLib.Variant('(s)', [PREFS_APP]), -1);
    if (!owned) return null;
    const [pid] = await ask('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'GetConnectionUnixProcessID', new GLib.Variant('(s)', [PREFS_APP]), -1);
    return pid;
}

function procText(path) {
    try {
        const [, bytes] = GLib.file_get_contents(path);
        return new TextDecoder().decode(bytes).trim();
    } catch (error) {
        return `unreadable (${error.message})`;
    }
}

// A property read is answered from the process's main loop, so no answer means it is stuck.
export async function describePrefsProcess(answerLimitMs = 5000) {
    const pid = await prefsProcessId();
    if (pid === null) return `no process owns ${PREFS_APP}`;
    const status = procText(`/proc/${pid}/status`).split('\n');
    const state = status.filter((line) => /^(State|Threads):/.test(line)).join(', ').replaceAll('\t', ' ');
    const wchan = procText(`/proc/${pid}/wchan`);
    let loop = 'answers';
    try {
        await ask(PREFS_APP, '/org/gnome/Shell/Extensions', 'org.freedesktop.DBus.Properties', 'Get', new GLib.Variant('(ss)', [PREFS_APP, 'ShellVersion']), answerLimitMs);
    } catch (error) {
        loop = `does not answer (${error.message})`;
    }
    return `pid ${pid}, ${state}, waits in ${wchan}, ${prefsWindows().length} windows, its main loop ${loop}`;
}

// SIGKILL, because a stuck process handles no other signal.
export async function endPrefsProcess() {
    const pid = await prefsProcessId();
    if (pid === null) return;
    Gio.Subprocess.new(['kill', '-KILL', String(pid)], Gio.SubprocessFlags.NONE).wait_check(null);
    let gone = false;
    const watch = Gio.DBus.session.watch_name(PREFS_APP, Gio.BusNameWatcherFlags.NONE, null, () => {
        gone = true;
    });
    try {
        await waitFor('the preferences process to leave the bus', () => gone && prefsWindows().length === 0, PREFS_LIMIT_MS);
    } finally {
        Gio.DBus.session.unwatch_name(watch);
    }
}
