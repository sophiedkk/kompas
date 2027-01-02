// The stand-ins for the systemd user manager (docs/architecture.md sections 10.15 and 13.2): a
// fake org.freedesktop.systemd1 on the throwaway bus with the two calls Kompas makes, as
// org.freedesktop.systemd1(5) declares them, and the harness's `systemd-run` on the PATH.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { startFakeService } from './fake-service.js';
import { assert } from './helpers.js';

const XML = `<node><interface name="org.freedesktop.systemd1.Manager">
<method name="ListUnitsByPatterns"><arg type="as" direction="in"/><arg type="as" direction="in"/><arg type="a(ssssssouso)" direction="out"/></method>
<method name="StopUnit"><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="o" direction="out"/></method>
</interface></node>`;

const home = () => GLib.get_home_dir();
const callsPath = () => GLib.build_filenamev([home(), 'kompas-systemd-run']);
const behaviourPath = () => GLib.build_filenamev([home(), 'kompas-systemd-run.sh']);

// Section 13.2: no check starts unless `systemd-run` is the stand-in and the bus and runtime
// folder are the throwaway ones, so a script of a check never reaches the developer's systemd.
export async function systemdThrowaway() {
    const program = GLib.find_program_in_path('systemd-run') ?? '';
    const runtime = GLib.getenv('XDG_RUNTIME_DIR') ?? '';
    const bus = GLib.getenv('DBUS_SESSION_BUS_ADDRESS') ?? '';
    assert(program.includes('/kompas-test.') && program.endsWith('/bin/systemd-run'), 'systemd-run is not the stand-in');
    assert(runtime.includes('/kompas-test.'), 'XDG_RUNTIME_DIR is not the throwaway folder');
    assert(bus !== '' && !bus.includes('/run/user/'), 'the session bus is not a throwaway one');
    assert(!GLib.file_test(`${runtime}/systemd/private`, GLib.FileTest.EXISTS), 'the runtime folder has a user manager');
}

function matches(unit, patterns) {
    return patterns.some((pattern) => {
        const [start, end] = pattern.split('*');
        return unit.startsWith(start) && unit.endsWith(end);
    });
}

// `units` are the running units. `hold` keeps ListUnitsByPatterns' replies until release(), and
// `fail` answers it with an error.
export async function startSystemd({ hold = false, fail = false } = {}) {
    const fake = { units: [], lists: [], stops: [], pending: [], hold, fail };
    const answer = ({ invocation, patterns }) => {
        const found = fake.units.filter((unit) => matches(unit, patterns));
        const rows = found.map((unit) => [unit, 'Kompas script', 'loaded', 'active', 'running', '', '/invented', 0, '', '/']);
        invocation.return_value(new GLib.Variant('(a(ssssssouso))', [rows]));
    };
    const impl = {
        ListUnitsByPatternsAsync([states, patterns], invocation) {
            fake.lists.push({ states, patterns });
            if (fake.fail) invocation.return_dbus_error('local.kompas.Error.List', 'invented list detail');
            else if (fake.hold) fake.pending.push({ invocation, patterns });
            else answer({ invocation, patterns });
        },
        StopUnitAsync([unit, mode], invocation) {
            fake.stops.push({ unit, mode });
            invocation.return_value(new GLib.Variant('(o)', ['/invented/job']));
        },
    };
    fake.release = () => {
        fake.hold = false;
        for (const call of fake.pending.splice(0)) answer(call);
    };
    const service = await startFakeService({ name: 'org.freedesktop.systemd1', path: '/org/freedesktop/systemd1', xml: XML, impl });
    fake.stop = () => {
        fake.release();
        service.stop();
    };
    return fake;
}

function children(path) {
    if (!GLib.file_test(path, GLib.FileTest.IS_DIR)) return [];
    const enumerator = Gio.File.new_for_path(path).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    const names = [];
    for (let info = enumerator.next_file(null); info !== null; info = enumerator.next_file(null)) names.push(info.get_name());
    enumerator.close(null);
    return names;
}

export function copiesPath() {
    return GLib.build_filenamev([GLib.getenv('XDG_RUNTIME_DIR'), 'kompas']);
}

export function copyFolders() {
    return children(copiesPath());
}

// The arguments of each recorded call of the stand-in, with the process that made it.
function recordedCalls() {
    return children(callsPath())
        .filter((name) => !name.startsWith('.'))
        .map((pid) => {
            const [, bytes] = GLib.file_get_contents(GLib.build_filenamev([callsPath(), pid]));
            return { pid, args: new TextDecoder().decode(bytes).split('\0').slice(0, -1) };
        });
}

function run(command) {
    const [, , , status] = GLib.spawn_command_line_sync(command);
    assert(status === 0, `${command} failed`);
}

function forget() {
    run(`rm -rf -- ${GLib.shell_quote(callsPath())} ${GLib.shell_quote(behaviourPath())} ${GLib.shell_quote(copiesPath())}`);
}

// Runs `body` with the stand-in doing `behaviour`, a piece of sh, after it recorded its call,
// and removes the records and copies afterwards.
export async function withStandIn(behaviour, body) {
    forget();
    const standIn = {
        calls: recordedCalls,
        behave(script) {
            GLib.file_set_contents(behaviourPath(), script);
        },
    };
    if (behaviour !== null) standIn.behave(behaviour);
    try {
        await body(standIn);
    } finally {
        forget();
    }
}
