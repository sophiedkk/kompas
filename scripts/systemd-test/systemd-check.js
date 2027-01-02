// Runs Kompas's copy and argument builder against a real systemd user manager
// (docs/architecture.md sections 10.15 and 13.4). scripts/test-systemd.fish starts it in its
// container, and it refuses to run anywhere else. Every name and text here is invented.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import { runArguments, scriptUnit, scriptUnitPattern } from './dist/lib/script-run.js';
import { makeCopy, removeCopy } from './dist/script-copy.js';
import { runningUnits } from './dist/script-units.js';

const HOME = GLib.get_home_dir();
const RUNTIME = GLib.getenv('XDG_RUNTIME_DIR');
const decoder = new TextDecoder();

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

const exists = (path) => GLib.file_test(path, GLib.FileTest.EXISTS);
const read = (path) => decoder.decode(GLib.file_get_contents(path)[1]);
const sleep = (ms) =>
    new Promise((resolve) =>
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => (resolve(), GLib.SOURCE_REMOVE)),
    );

async function waitFor(description, condition, limit = 20000) {
    const deadline = GLib.get_monotonic_time() + limit * 1000;
    while (!condition()) {
        assert(GLib.get_monotonic_time() < deadline, `timed out waiting for ${description}`);
        await sleep(100);
    }
}

function command(...argv) {
    const process = Gio.Subprocess.new(
        argv,
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    );
    const [, out] = process.communicate_utf8(null, null);
    return { status: process.get_if_exited() ? process.get_exit_status() : -1, out: out.trim() };
}

// Starts `lines` as Kompas starts a script, from a copy. `done` gives the exit status of
// systemd-run and its output.
function start(lines, { output = false, text = null, interpreter = '#!/bin/bash' } = {}) {
    const fileName = 'zqcheck.sh';
    const runId = GLib.uuid_string_random().replaceAll('-', '');
    const digest = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, fileName, -1);
    const bytes = new TextEncoder().encode(`${interpreter}\n${lines}\n`);
    const { folder, copy } = makeCopy({ runtimeDir: RUNTIME, runId, fileName, bytes });
    const unit = scriptUnit(digest, runId);
    const pipe = output ? Gio.SubprocessFlags.STDOUT_PIPE : Gio.SubprocessFlags.STDOUT_SILENCE;
    const process = Gio.Subprocess.new(
        runArguments({ unit, folder, copy, text, output }),
        pipe | Gio.SubprocessFlags.STDERR_SILENCE,
    );
    const done = new Promise((resolve) => {
        process.communicate_async(null, null, (_source, result) => {
            const [, out] = process.communicate_finish(result);
            resolve({
                status: process.get_if_exited() ? process.get_exit_status() : -1,
                out: decoder.decode(out?.toArray() ?? new Uint8Array()),
            });
        });
    });
    return { unit, folder, copy, done, pattern: scriptUnitPattern(digest) };
}

const gone = (run) => waitFor(`${run.folder} to go`, () => !exists(run.folder));
const unitsLeft = () =>
    command('systemctl', '--user', 'list-units', '--all', '--no-legend', 'kompas-script-*').out;
const property = (unit, name) =>
    command('systemctl', '--user', 'show', '--property', name, '--value', unit).out;

// Section 10.15: the text is the first argument, byte for byte, and no shell or systemd
// syntax reads it.
async function textArrives() {
    const texts = [
        '--user=root',
        '%h %n 100% %%',
        '$HOME ${PATH} $$',
        `'a' "b" \\n ; c`,
        'one\ntwo',
        'x'.repeat(4096),
        '${HOME}',
        ';x',
        '-x',
        '--',
        '--wait',
        '--property=ExecStartPost=/usr/bin/false',
        '\u{1F331}'.repeat(1024),
        '',
    ];
    for (const text of texts) {
        const run = start('printf "%s|%s" "$#" "$1"', { output: true, text });
        const { status, out } = await run.done;
        assert(
            status === 0 && out === `1|${text}`,
            `${JSON.stringify(text.slice(0, 20))} arrived as ${JSON.stringify(out.slice(0, 60))}`,
        );
    }
}

// Section 10.15: the script runs from the copy, in your home folder, with an empty standard
// input, SIGPIPE at its default, in app.slice and with the unit's limits.
async function serviceAsDesigned() {
    const lines =
        'echo "$0"; pwd; wc -c; grep SigIgn /proc/self/status; cat /proc/self/oom_score_adj; cat /proc/self/cgroup; cat /sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)/pids.max';
    const run = start(lines, { output: true });
    const { status, out } = await run.done;
    assert(status === 0, `status ${status}`);
    const [self, folder, input, ignored, score, cgroup, tasks] = out.split('\n');
    assert(self === run.copy && folder === HOME && input === '0', out);
    assert(
        (BigInt(`0x${ignored.split(/\s+/)[1]}`) & (1n << 12n)) === 0n,
        `SIGPIPE is ignored: ${ignored}`,
    );
    assert(score === '200' && cgroup.includes('/app.slice/') && tasks === '4096', out);
    await gone(run);
}

// Section 10.15: the copy goes after a normal end, a failure and a failed start, and no unit
// stays, for a script with output and one without.
async function copyGoes() {
    const cases = [
        ['true', {}, 0],
        ['exit 3', {}, 3],
        ['true', { interpreter: '#!/nonexistent/zqshell' }, 1],
    ];
    for (const output of [false, true]) {
        for (const [lines, options, expected] of cases) {
            const run = start(lines, { ...options, output });
            const { status } = await run.done;
            // A script without output is reported by its start alone.
            const failedStart = options.interpreter !== undefined;
            if (output || failedStart)
                assert((status === 0) === (expected === 0), `${lines}: systemd-run gave ${status}`);
            else assert(status === 0, `a start gave ${status}`);
            await gone(run);
        }
    }
    await waitFor('the units to be collected', () => unitsLeft() === '');
}

// Section 10.15: a script that only runs leaves what it starts running; one that shows output
// ends it.
async function whatItStarts() {
    for (const output of [false, true]) {
        const file = `${HOME}/child-${output}`;
        const run = start(`sleep 60 >/dev/null 2>&1 & echo $! >'${file}'`, { output });
        await run.done;
        await waitFor('the child', () => exists(file) && read(file).endsWith('\n'));
        await gone(run);
        const pid = read(file).trim();
        const runs = () => exists(`/proc/${pid}`) && !read(`/proc/${pid}/stat`).includes(') Z ');
        if (output) await waitFor('the child to be stopped', () => !runs());
        else {
            await sleep(500);
            assert(runs(), 'the child of a script without output was stopped');
            command('kill', pid);
        }
    }
}

// Section 10.15: past 30 s a script that shows output fails, even one that ends well on the
// signal.
async function timeLimit() {
    const started = GLib.get_monotonic_time();
    const run = start('trap "exit 0" TERM; sleep 120 & wait', { output: true });
    const { status } = await run.done;
    const seconds = (GLib.get_monotonic_time() - started) / 1e6;
    assert(status !== 0 && seconds >= 29 && seconds < 60, `status ${status} after ${seconds} s`);
    await gone(run);
}

// Section 10.15: a script that ignores the stop signal is killed 5 s after its limit.
async function ignoresStop() {
    const started = GLib.get_monotonic_time();
    const run = start('trap "" TERM; sleep 120 & wait; sleep 120', { output: true });
    const { status } = await run.done;
    const seconds = (GLib.get_monotonic_time() - started) / 1e6;
    assert(status !== 0 && seconds >= 34 && seconds < 50, `status ${status} after ${seconds} s`);
    await gone(run);
}

// Section 10.15: the units that run are found by their pattern, and logout of the graphical
// session stops a script that still runs.
async function sessionEnd() {
    const config = `${GLib.get_user_config_dir()}/systemd/user`;
    GLib.mkdir_with_parents(config, 0o700);
    // graphical-session.target refuses a manual start, so a session target wants it, as
    // gnome-session's does.
    GLib.file_set_contents(
        `${config}/kompas-session.target`,
        '[Unit]\nBindsTo=graphical-session.target\n',
    );
    command('systemctl', '--user', 'daemon-reload');
    assert(
        command('systemctl', '--user', 'start', 'kompas-session.target').status === 0,
        'no session target',
    );
    const run = start('sleep 120');
    await run.done;
    const units = await runningUnits(run.pattern, new Gio.Cancellable());
    assert(units.join() === run.unit, `ListUnitsByPatterns gave ${units.join()}`);
    command('systemctl', '--user', 'stop', 'kompas-session.target');
    await waitFor(
        'the script to stop with the session',
        () => property(run.unit, 'ActiveState') !== 'active',
    );
    await gone(run);
}

function canary() {
    return command('systemctl', '--user', 'is-active', 'kompas-canary.service').out === 'active';
}

// A service beside the script, which has to outlive the fork bomb and the memory hog.
function startCanary() {
    command('systemctl', '--user', 'reset-failed');
    assert(
        command('systemd-run', '--user', '--quiet', '--unit=kompas-canary', 'sleep', '600')
            .status === 0,
        'no canary',
    );
}

function stopCanary() {
    command('systemctl', '--user', 'stop', 'kompas-canary.service');
}

// Section 10.15: a fork bomb stays within the unit's 4096 tasks, the rest of the session goes
// on, and nothing of it is left after its 30 s.
async function forkBomb() {
    startCanary();
    try {
        const run = start('bomb() { bomb | bomb & }; bomb 2>/dev/null; sleep 120', {
            output: true,
        });
        const group = () => `/sys/fs/cgroup${property(run.unit, 'ControlGroup')}`;
        await waitFor('the unit', () => property(run.unit, 'ControlGroup') !== '');
        const path = group();
        let most = 0;
        await waitFor('the bomb to hit the limit', () => {
            most = Math.max(most, Number(read(`${path}/pids.current`)));
            return /max [1-9]/u.test(read(`${path}/pids.events`));
        });
        assert(most <= 4096, `${most} tasks`);
        assert(canary(), 'the canary is gone');
        assert(
            command('systemd-run', '--user', '--quiet', '--wait', 'true').status === 0,
            'the session starts nothing new',
        );
        const { status } = await run.done;
        assert(status !== 0, 'the bomb ended well');
        await waitFor('the bomb to be gone', () => !exists(path), 90000);
        // NOTE: docs/architecture.md section 13.4: systemd cannot spawn ExecStopPost in a unit
        // at its task limit, so Kompas removes the copy when systemd-run fails, as here.
        removeCopy(run.folder);
        await gone(run);
        assert(canary(), 'the canary is gone after the bomb');
    } finally {
        stopCanary();
    }
}

// Section 10.15: a memory hog is killed by the kernel, and the rest of the session goes on.
async function memoryHog() {
    startCanary();
    try {
        const run = start('tail /dev/zero', { output: true });
        const { status } = await run.done;
        assert(status !== 0, 'the hog ended well');
        assert(
            /oom_kill [1-9]/u.test(read('/sys/fs/cgroup/memory.events')),
            'the kernel killed nothing for its memory',
        );
        assert(canary(), 'the canary is gone');
        assert(
            command('systemctl', '--user', 'show-environment').status === 0,
            'the user manager is gone',
        );
        await gone(run);
    } finally {
        stopCanary();
    }
}

// A script that still runs when scripts/test-systemd.fish logs the user out.
async function logout() {
    const { status } = await start('sleep 4242').done;
    assert(status === 0, `status ${status}`);
}

const checks = {
    textArrives,
    serviceAsDesigned,
    copyGoes,
    whatItStarts,
    timeLimit,
    ignoresStop,
    sessionEnd,
    forkBomb,
    memoryHog,
};

async function main([which]) {
    // The fork bomb and the memory hog run in the test's container only.
    assert(
        GLib.getenv('container') === 'podman' || exists('/run/.containerenv'),
        'this is not the test container',
    );
    assert(GLib.get_user_name() === 'kompas', 'this is not the test user');
    let failed = 0;
    const selected = which === 'logout' ? { logout } : checks;
    for (const [name, check] of Object.entries(selected)) {
        try {
            await check();
            print(`SYSTEMD-TEST PASS ${name}`);
        } catch (error) {
            print(`SYSTEMD-TEST FAIL ${name}: ${error.message}`);
            failed = 1;
        }
    }
    return failed;
}

const loop = GLib.MainLoop.new(null, false);
let code = 1;
main(System.programArgs)
    .then((result) => (code = result))
    .catch((error) => printerr(error.message))
    .finally(() => loop.quit());
await loop.runAsync();
System.exit(code);
