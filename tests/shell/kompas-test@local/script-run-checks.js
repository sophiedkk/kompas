// Running a script (docs/architecture.md section 10.15), against the stand-ins of
// fake-systemd.js. Every name and text here is invented.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { copiesPath, copyFolders, startSystemd, withStandIn } from './fake-systemd.js';
import {
    HISTORY_PATH,
    KOMPAS_UUID,
    assert,
    idle,
    kompas,
    kompasLogLines,
    logLines,
    popup,
    searchFor,
    selectResult,
    settings,
    tapKey,
    waitFor,
    waitForState,
    withKeyboard,
    withOpenPopup,
    withOsd,
    withSetting,
} from './helpers.js';
import { J, pressHotkey, withHotkeys } from './hotkey-checks.js';
import { scriptId, text, withApproved, withFolderRead, withScriptFolder, writeScript } from './script-checks.js';

const ICON = 'utilities-terminal-symbolic';
const NEEDS = 'This script needs approval in Kompas Preferences';
const RUNNING = 'This script is still running';
const NO_MANAGER = 'Running a script needs the systemd user manager';
const FAILED = 'The script failed';
// In every title, file name and text a check makes, so a log line with one shows.
export const MARK = 'zzscript';

const sha256 = (data) => GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, data, -1);

// Runs `body` with an approved script `name`, the fake manager and the stand-in.
export async function withRunnable({ name, contents, behaviour = null, manager = {} }, body) {
    await withScriptFolder(() =>
        withStandIn(behaviour, async (standIn) => {
            const fake = await startSystemd(manager);
            try {
                await withApproved({ [name]: contents }, async () => {
                    writeScript(name, contents);
                    await body({ standIn, fake });
                });
            } finally {
                fake.stop();
            }
        }),
    );
}

// Runs `body` with `press`, which presses the hotkey of the script `name`.
export function withScriptHotkey(name, body) {
    return withHotkeys([[1, scriptId(name), name, J]], () =>
        withKeyboard((keyboard) => body(() => pressHotkey(keyboard, J))),
    );
}

function settle(milliseconds = 300) {
    const end = GLib.get_monotonic_time() + milliseconds * 1000;
    return waitFor(`${milliseconds} ms to pass`, () => GLib.get_monotonic_time() > end, milliseconds + 2000);
}

function mode(path) {
    const info = Gio.File.new_for_path(path).query_info('unix::mode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    return info.get_attribute_uint32('unix::mode') & 0o7777;
}

function contentsOf(path) {
    const [, bytes] = GLib.file_get_contents(path);
    return new TextDecoder().decode(bytes);
}

// Section 10.15: the stand-in gets the properties, and runs a copy of the approved bytes that
// only you can open.
function assertStarted({ pid }, args, name, contents) {
    const unit = args.find((arg) => arg.startsWith('--unit='));
    const pattern = new RegExp(`^--unit=kompas-script-${sha256(name).slice(0, 16)}-([0-9a-f]{32})\\.service$`);
    const runId = pattern.exec(unit ?? '')?.[1];
    assert(runId, `call ${pid} has the unit ${unit}`);
    const folder = `${copiesPath()}/${runId}`;
    const copy = `${folder}/script.sh`;
    const expected = [
        '--user',
        '--quiet',
        unit,
        '--description=Kompas script',
        '--slice=app.slice',
        '--expand-environment=no',
        '--property=Type=exec',
        '--property=CollectMode=inactive-or-failed',
        '--property=TasksMax=4096',
        '--property=OOMPolicy=kill',
        '--property=OOMScoreAdjust=200',
        '--property=IgnoreSIGPIPE=no',
        '--property=PartOf=graphical-session.target',
        `--property=ExecStopPost=/usr/bin/rm -rf -- ${folder}`,
        '--property=StandardOutput=null',
        '--property=StandardError=null',
        '--property=KillMode=process',
        '--property=RuntimeMaxSec=86400',
        '--',
        copy,
    ];
    assert(JSON.stringify(args) === JSON.stringify(expected), `systemd-run got ${JSON.stringify(args)}`);
    assert(contentsOf(copy) === contents, 'the copy holds other bytes');
    for (const path of [copiesPath(), folder, copy]) assert(mode(path) === 0o700, `${path} has mode ${mode(path).toString(8)}`);
}

// Section 10.15, with sections 10.10 and 10.13: Enter, an alias and a hotkey each start a copy
// of the approved bytes; no log line, argument or history entry names the script.
async function scriptRuns() {
    const name = `zqrun-${MARK}.sh`;
    const contents = text('# kompas.title: Zqtitle Invented', 'true');
    await withRunnable({ name, contents }, async ({ standIn, fake }) => {
        const before = logLines(MARK);
        await withKeyboard(async (keyboard) => {
            const enter = async (query) => {
                await withOpenPopup(async (target) => {
                    await searchFor(target, query, scriptId(name));
                    await selectResult(keyboard, target, scriptId(name));
                    tapKey(keyboard, Clutter.KEY_Return);
                    await waitFor('the popup to close', () => !target.isOpen);
                });
            };
            await enter('zqtitle');
            await waitFor('the first start', () => standIn.calls().length === 1);
            await withSetting(settings(), 'aliases', new GLib.Variant('a(sss)', [['zqalias', scriptId(name), name]]), async () => {
                await enter('zqalias');
                await waitFor('the start by the alias', () => standIn.calls().length === 2);
            });
        });
        await withScriptHotkey(name, async (press) => {
            press();
            await waitFor('the start by the hotkey', () => standIn.calls().length === 3);
        });
        for (const call of standIn.calls()) assertStarted(call, call.args, name, contents);
        const [{ states, patterns }] = fake.lists;
        assert(states.join() === 'active,activating,reloading,deactivating', `ListUnitsByPatterns got ${states.join()}`);
        assert(patterns.join() === `kompas-script-${sha256(name).slice(0, 16)}-*.service`, `ListUnitsByPatterns got ${patterns.join()}`);
        assert(logLines(MARK) === before && logLines('Zqtitle') === 0, 'a log line names the script');
        const history = GLib.file_test(HISTORY_PATH, GLib.FileTest.EXISTS) ? contentsOf(HISTORY_PATH) : '';
        assert(!history.includes(MARK) && !history.includes('Zqtitle') && !history.includes('zqalias'), 'the history holds the script');
    });
}

// Section 10.15: a file that changed after its approval runs nothing, from Enter on a row that
// still shows it as approved, from its alias and from its hotkey.
async function scriptRunsChanged() {
    const name = `zqchanged-${MARK}.sh`;
    const contents = text('true');
    await withRunnable({ name, contents }, async ({ standIn }) => {
        const change = () => writeScript(name, text('echo changed'));
        await withFolderRead((folderRead) =>
            withKeyboard(async (keyboard) => {
                for (const query of ['zqchanged', 'zqalias']) {
                    writeScript(name, contents);
                    await withSetting(settings(), 'aliases', new GLib.Variant('a(sss)', [['zqalias', scriptId(name), name]]), () =>
                        withOpenPopup(async (target) => {
                            await searchFor(target, query, scriptId(name));
                            await selectResult(keyboard, target, scriptId(name));
                            await folderRead();
                            change();
                            await withOsd(NEEDS, ICON, () => {
                                tapKey(keyboard, Clutter.KEY_Return);
                            });
                        }),
                    );
                }
            }),
        );
        writeScript(name, contents);
        await withScriptHotkey(name, async (press) => {
            change();
            await withOsd(NEEDS, ICON, press);
        });
        assert(standIn.calls().length === 0 && copyFolders().length === 0, 'the changed script started');
    });
}

// Section 10.15: a script that you may no longer execute runs nothing from its hotkey, though
// its approval still covers its bytes, and no view asks for its text.
async function scriptRunNotExecutable() {
    const name = `zqmode-${MARK}.sh`;
    const contents = text('# kompas.text: Zqhint invented', 'true');
    await withRunnable({ name, contents }, async ({ standIn }) => {
        writeScript(name, contents, 0o644);
        await withScriptHotkey(name, async (press) => {
            await withOsd('This script is not executable', ICON, press);
        });
        assert(!popup().isOpen, 'the popup opened');
        assert(standIn.calls().length === 0 && copyFolders().length === 0, 'the script started');
        assert(logLines(MARK) === 0, 'a log line names the script');
    });
}

// Section 10.15: a second start is refused while the first is starting, while systemd runs its
// unit and after a screen lock.
async function scriptRunsOnce() {
    const name = `zqonce-${MARK}.sh`;
    await withRunnable({ name, contents: text('true'), manager: { hold: true } }, async ({ standIn, fake }) => {
        await withScriptHotkey(name, async (press) => {
            press();
            await waitFor('the first start to ask systemd', () => fake.pending.length === 1);
            await withOsd(RUNNING, ICON, press);
            assert(fake.lists.length === 1, 'the second press asked systemd');
            fake.release();
            await waitFor('the start', () => standIn.calls().length === 1);
            fake.units.push(`kompas-script-${sha256(name).slice(0, 16)}-${'a'.repeat(32)}.service`);
            await withOsd(RUNNING, ICON, press);
        });
        assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
        await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitForState('active again', ExtensionState.ACTIVE);
        await withScriptHotkey(name, async (press) => {
            await withOsd(RUNNING, ICON, press);
        });
        assert(standIn.calls().length === 1, `${standIn.calls().length} starts`);
    });
}

// Section 10.15: without a user manager, or with one that fails, Kompas runs nothing and says so.
async function scriptRunsWithoutManager() {
    const name = `zqalone-${MARK}.sh`;
    const contents = text('true');
    await withScriptFolder(() =>
        withStandIn(null, (standIn) =>
            withApproved({ [name]: contents }, async () => {
                writeScript(name, contents);
                await withScriptHotkey(name, async (press) => {
                    await withOsd(NO_MANAGER, ICON, press);
                    const fake = await startSystemd({ fail: true });
                    try {
                        await withOsd(NO_MANAGER, ICON, press);
                    } finally {
                        fake.stop();
                    }
                });
                assert(standIn.calls().length === 0 && copyFolders().length === 0, 'the script started');
                assert(logLines('invented list detail') === 0, 'the log holds the message of the error');
            }),
        ),
    );
}

// Section 10.15: a start that fails, a systemd-run that cannot be spawned, a folder of copies
// that is a link and a file that is gone or cannot be read each say that the script failed, and
// leave no copy.
async function scriptRunFails() {
    const name = `zqfail-${MARK}.sh`;
    const contents = text('true');
    await withRunnable({ name, contents, behaviour: 'exit 1' }, async ({ standIn }) => {
        const program = Gio.File.new_for_path(GLib.find_program_in_path('systemd-run'));
        const setProgramMode = (value) => program.set_attribute_uint32('unix::mode', value, Gio.FileQueryInfoFlags.NONE, null);
        const noCopies = () => waitFor('the copy to go', () => copyFolders().length === 0);
        await withScriptHotkey(name, async (press) => {
            await withOsd(FAILED, ICON, press);
            await noCopies();
            assert(standIn.calls().length === 1, 'systemd-run did not run');
            setProgramMode(0o644);
            try {
                await withOsd(FAILED, ICON, press);
                await noCopies();
            } finally {
                setProgramMode(0o755);
            }
            const copies = Gio.File.new_for_path(copiesPath());
            copies.delete(null);
            const elsewhere = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-elsewhere']);
            GLib.mkdir_with_parents(elsewhere, 0o700);
            copies.make_symbolic_link(elsewhere, null);
            try {
                await withOsd(FAILED, ICON, press);
                assert(Gio.File.new_for_path(elsewhere).enumerate_children('standard::name', 0, null).next_file(null) === null, 'a copy went through the link');
            } finally {
                copies.delete(null);
                Gio.File.new_for_path(elsewhere).delete(null);
            }
            const path = GLib.build_filenamev([GLib.get_user_config_dir(), 'kompas', 'scripts', name]);
            const file = Gio.File.new_for_path(path);
            file.set_attribute_uint32('unix::mode', 0o111, Gio.FileQueryInfoFlags.NONE, null);
            // Root reads every file, so CI's container skips this one.
            if (new Gio.Credentials().get_unix_user() !== 0) await withOsd(FAILED, ICON, press);
            file.delete(null);
            await withOsd(FAILED, ICON, press);
        });
        assert(standIn.calls().length === 1, 'a script that could not be started ran systemd-run');
        assert(kompasLogLines('scripts: a run failed') > 0 && logLines(MARK, 'scripts:') === 0, 'the failure is not logged by code alone');
    });
}

// Section 10.15: the approval is read after the file, and a folder that any user may write
// holds nothing that runs.
async function scriptRunRefused() {
    const name = `zqrefused-${MARK}.sh`;
    await withRunnable({ name, contents: text('true') }, async ({ standIn }) => {
        const folder = GLib.build_filenamev([GLib.get_user_config_dir(), 'kompas', 'scripts']);
        const setFolderMode = (value) => Gio.File.new_for_path(folder).set_attribute_uint32('unix::mode', value, Gio.FileQueryInfoFlags.NONE, null);
        await withScriptHotkey(name, async (press) => {
            setFolderMode(0o757);
            await withOsd(NEEDS, ICON, press);
            setFolderMode(0o755);
        });
        assert(standIn.calls().length === 0 && copyFolders().length === 0, 'the script started');
    });
}

// Section 10.13: a script that asks for text never runs without it, also when the view that
// asks cannot open.
async function scriptRunAsksText() {
    const name = `zqasks-${MARK}.sh`;
    await withRunnable({ name, contents: text('# kompas.text: Zqhint', 'true') }, async ({ standIn }) => {
        const target = popup();
        target.openView = () => false;
        try {
            await withScriptHotkey(name, async (press) => {
                await withOsd(FAILED, ICON, press);
            });
        } finally {
            delete target.openView;
        }
        assert(standIn.calls().length === 0 && copyFolders().length === 0, 'the script ran without its text');
    });
}

// Holds the callback of the `count`th call of `method` on `prototype`: `reached` is then true,
// and `release()` runs it. `restore()` puts the method back.
function holdCallback([prototype, method, count]) {
    const own = Object.getOwnPropertyDescriptor(prototype, method);
    const original = prototype[method];
    let calls = 0;
    const held = {
        reached: false,
        release: () => {},
        restore() {
            if (own) Object.defineProperty(prototype, method, own);
            else delete prototype[method];
        },
    };
    prototype[method] = function (...args) {
        calls += 1;
        if (calls !== count) return original.apply(this, args);
        const callback = args.pop();
        return original.apply(this, [
            ...args,
            (source, result) => {
                held.release = () => callback(source, result);
                held.reached = true;
            },
        ]);
    };
    return held;
}

// The prototypes of the classes the reads of a run go through, which GJS gives their own methods.
function prototypes() {
    const path = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-probe']);
    GLib.file_set_contents(path, '');
    const file = Gio.File.new_for_path(path);
    const stream = file.read(null);
    const found = { file: Object.getPrototypeOf(file), stream: Object.getPrototypeOf(stream), input: Gio.InputStream.prototype };
    stream.close(null);
    file.delete(null);
    return found;
}

// Section 10.15, with section 4.2: disable() at each await of a start leaves nothing that
// starts later. The reply arrives only once Kompas is disabled.
async function scriptRunDisabled() {
    const name = `zqoff-${MARK}.sh`;
    await withRunnable({ name, contents: text('true') }, async ({ standIn, fake }) => {
        const { file, stream, input } = prototypes();
        const steps = [
            ['ListUnitsByPatterns', null],
            ['the query of the folder', [file, 'query_info_async', 1]],
            ['the query of the file', [file, 'query_info_async', 2]],
            ['the open', [file, 'read_async', 1]],
            ['the query of the stream', [stream, 'query_info_async', 1]],
            ['the read', [input, 'read_bytes_async', 1]],
        ];
        for (const [step, patch] of steps) {
            fake.hold = patch === null;
            await withScriptHotkey(name, async (press) => {
                const held = patch === null ? null : holdCallback(patch);
                try {
                    press();
                    await waitFor(`the start to reach ${step}`, () => (held ? held.reached : fake.pending.length === 1));
                    held?.restore();
                    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
                    await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
                    if (held) held.release();
                    else fake.release();
                    await settle();
                    assert(standIn.calls().length === 0 && copyFolders().length === 0, `a script started after disable() at ${step}`);
                } finally {
                    held?.restore();
                    Main.extensionManager.enableExtension(KOMPAS_UUID);
                    await waitForState('active again', ExtensionState.ACTIVE);
                }
            });
        }
    });
}

// Section 10.15: a script that shows no output runs on after disable(), and nothing stops its
// unit.
async function scriptRunsOn() {
    const name = `zqon-${MARK}.sh`;
    const done = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-script-done']);
    const go = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-script-go']);
    // The stand-in waits, as the script's own process would, until the check lets it end.
    const behaviour = `for i in $(seq 500); do [ -f "${go}" ] && break; sleep 0.02; done\n[ -f "${go}" ] && touch "${done}"`;
    await withRunnable({ name, contents: text('true'), behaviour }, async ({ standIn, fake }) => {
        await withScriptHotkey(name, async (press) => {
            press();
            await waitFor('the start', () => standIn.calls().length === 1);
        });
        try {
            assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
            await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
            GLib.file_set_contents(go, '');
            await waitFor('the script to end by itself', () => GLib.file_test(done, GLib.FileTest.EXISTS));
            await idle();
            assert(fake.stops.length === 0, 'disable() stopped the unit');
        } finally {
            Main.extensionManager.enableExtension(KOMPAS_UUID);
            await waitForState('active again', ExtensionState.ACTIVE);
            for (const path of [go, done]) if (GLib.file_test(path, GLib.FileTest.EXISTS)) Gio.File.new_for_path(path).delete(null);
        }
    });
}

// Section 10.15: enable() removes the copies more than a minute old that no unit runs, and none
// when systemd does not answer.
async function scriptOldCopies() {
    await withScriptFolder(() =>
        withStandIn(null, async () => {
            const [old, running, young, other] = ['a'.repeat(32), 'b'.repeat(32), 'c'.repeat(32), 'notes'];
            const now = Math.floor(GLib.get_real_time() / 1000000);
            for (const folder of [old, running, young, other]) {
                const path = `${copiesPath()}/${folder}`;
                GLib.mkdir_with_parents(path, 0o700);
                GLib.file_set_contents(`${path}/script`, '#!/bin/sh\n');
                if (folder !== young)
                    Gio.File.new_for_path(path).set_attribute_uint64('time::modified', now - 120, Gio.FileQueryInfoFlags.NONE, null);
            }
            const restart = async () => {
                assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
                await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
                Main.extensionManager.enableExtension(KOMPAS_UUID);
                await waitForState('active again', ExtensionState.ACTIVE);
            };
            const failures = kompasLogLines('removing old copies failed');
            await restart();
            await waitFor('the failure to be logged', () => kompasLogLines('removing old copies failed') > failures);
            assert(copyFolders().length === 4, 'a copy went without an answer from systemd');
            const fake = await startSystemd();
            try {
                fake.units.push(`kompas-script-0123456789abcdef-${running}.service`);
                await restart();
                await waitFor('the old copy to go', () => !copyFolders().includes(old));
                assert(copyFolders().sort().join() === [running, young, other].join(), copyFolders().join());
            } finally {
                fake.stop();
            }
        }),
    );
}

export const scriptRunChecks = [
    ['script-runs', scriptRuns],
    ['script-runs-changed', scriptRunsChanged],
    ['script-run-not-executable', scriptRunNotExecutable],
    ['script-runs-once', scriptRunsOnce],
    ['script-runs-without-manager', scriptRunsWithoutManager],
    ['script-run-fails', scriptRunFails],
    ['script-run-refused', scriptRunRefused],
    ['script-run-asks-text', scriptRunAsksText],
    ['script-run-disabled', scriptRunDisabled],
    ['script-runs-on', scriptRunsOn],
    ['script-old-copies', scriptOldCopies],
];
