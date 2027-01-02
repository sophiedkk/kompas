// Script rows (docs/architecture.md section 10.13). Every name and text here is invented.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    KOMPAS_UUID,
    PREFS_LIMIT_MS,
    WEB_ID,
    assert,
    childNamed,
    closePrefsWindows,
    findActors,
    idle,
    kompas,
    kompasLogLines,
    listed,
    logLines,
    passDisplay,
    popup,
    prefsWindows,
    requirePopup,
    rowFor,
    searchFor,
    selectResult,
    settings,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withOsd,
    withSetting,
} from './helpers.js';
import { startSystemd, withStandIn } from './fake-systemd.js';
import { J, pressHotkey, withHotkeys } from './hotkey-checks.js';
import { snippetId, withSnippets } from './snippet-checks.js';

const LIMIT_BYTES = 64 * 1024;
// In every title, file name and text that a check makes, so a log line with one shows.
const MARK = 'zzscript';
const ICON = 'utilities-terminal-symbolic';
const NEEDS_MESSAGE = 'This script needs approval in Kompas Preferences';

export function scriptId(fileName) {
    return `script:${fileName}`;
}

export function scriptsPath() {
    const config = GLib.get_user_config_dir();
    // The harness's throwaway folder; a check deletes what is in it.
    assert(config.includes('kompas-test.'), 'XDG_CONFIG_HOME is not the throwaway folder');
    return GLib.build_filenamev([config, 'kompas', 'scripts']);
}

export function pathOf(name) {
    return GLib.build_filenamev([scriptsPath(), name]);
}

export function setMode(path, mode) {
    Gio.File.new_for_path(path).set_attribute_uint32('unix::mode', mode, Gio.FileQueryInfoFlags.NONE, null);
}

export function text(...lines) {
    return ['#!/bin/sh', ...lines, ''].join('\n');
}

export function writeScript(name, contents = text(), mode = 0o755) {
    GLib.file_set_contents(pathOf(name), contents);
    setMode(pathOf(name), mode);
}

export function run(command) {
    const [, , errors, status] = GLib.spawn_command_line_sync(command);
    assert(status === 0, `${command} failed: ${new TextDecoder().decode(errors)}`);
}

function removeTree(file) {
    if (file.query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null) === Gio.FileType.DIRECTORY) {
        const children = file.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        for (let info = children.next_file(null); info !== null; info = children.next_file(null)) removeTree(children.get_child(info));
    }
    file.delete(null);
}

// Runs `body` with an empty scripts folder, and removes the folder afterwards.
export async function withScriptFolder(body) {
    const path = scriptsPath();
    GLib.mkdir_with_parents(path, 0o755);
    setMode(path, 0o755);
    try {
        await body(path);
    } finally {
        run(`rm -rf -- ${GLib.shell_quote(path)}`);
    }
}

// The approval record of section 10.14, from `{ name: contents }`.
export function withApproved(approved, body) {
    const record = Object.entries(approved).map(([name, contents]) => [name, GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, contents, -1)]);
    return withSetting(settings(), 'scripts', new GLib.Variant('a(ss)', record), body);
}

function scriptIds(target) {
    return target.resultIds.filter((id) => id.startsWith('script:'));
}

function rowText(target, id, name) {
    return childNamed(rowFor(target, id), name)?.text ?? null;
}

function module(name) {
    return import(`${kompas().dir.get_uri()}/${name}.js`);
}

// A source of its own, opened and read to the end; `body` gets it and the number of changes.
async function withOwnSource(body) {
    const { ScriptSource } = await module('sources/scripts');
    const source = new ScriptSource(settings(), { run() {}, askApproval() {} });
    let changes = 0;
    try {
        source.open(() => changes++);
        await source.reading;
        await body(source, () => changes);
    } finally {
        source.destroy();
    }
}

// Runs `body` with a function that waits for the popup's read of the folder. Until that read
// ends, a change of a file shows in the open popup.
export async function withFolderRead(body) {
    const { ScriptSource } = await module('sources/scripts');
    const original = ScriptSource.prototype.open;
    let source = null;
    ScriptSource.prototype.open = function (changed) {
        source = this;
        original.call(this, changed);
    };
    try {
        await body(() => source.reading);
    } finally {
        ScriptSource.prototype.open = original;
    }
}

function names(source, query) {
    source.search(query);
    return source.answer().results.map(({ item }) => item.name);
}

// Counts the calls of `method` while `body` runs. `first` wraps the first call.
async function watching(method, first, body) {
    const prototype = Gio.InputStream.prototype;
    const original = prototype[method];
    let calls = 0;
    prototype[method] = function (...args) {
        calls += 1;
        const call = () => original.apply(this, args);
        return calls === 1 && first ? first(call, args) : call();
    };
    try {
        await body(() => calls);
    } finally {
        prototype[method] = original;
    }
}

// Section 10.13: a pipe, a link to an endless device, a file over 64 KiB, a program, a name
// that is not UTF-8, a folder, hidden, backup and plain files are not listed, nor logged.
async function scriptsHostileFolder() {
    await withScriptFolder(async (folder) => {
        const good = `zqhostile-good-${MARK}`;
        writeScript(good);
        writeScript(`zqhostile-full-${MARK}`, '#!'.padEnd(LIMIT_BYTES, 'x'));
        writeScript(`zqhostile-over-${MARK}`, '#!'.padEnd(LIMIT_BYTES + 1, 'x'));
        writeScript(`zqhostile-plain-${MARK}`, text(), 0o644);
        writeScript(`zqhostile-open-${MARK}`, text(), 0o757);
        writeScript(`.zqhostile-hidden-${MARK}`);
        writeScript(`zqhostile-backup-${MARK}~`);
        writeScript(`zqhostile-binary-${MARK}`, 'echo no interpreter line\n');
        writeScript(`zqhostile-control-${MARK}\u0007`);
        GLib.mkdir_with_parents(pathOf(`zqhostile-folder-${MARK}`), 0o755);
        run(`mkfifo -m 755 ${GLib.shell_quote(pathOf(`zqhostile-pipe-${MARK}`))}`);
        Gio.File.new_for_path(pathOf(`zqhostile-zero-${MARK}`)).make_symbolic_link('/dev/zero', null);
        Gio.File.new_for_path(pathOf(`zqhostile-link-${MARK}`)).make_symbolic_link(pathOf(good), null);
        Gio.File.new_for_path(pathOf(`zqhostile-gone-${MARK}`)).make_symbolic_link('/nonexistent/zqhostile', null);
        // Bytes that are no UTF-8, which only a shell command can name.
        run(`sh -c 'f="$0/zqhostile-latin-$(printf "\\377")"; printf "#!/bin/sh\\n" >"$f"; chmod 755 "$f"' ${GLib.shell_quote(folder)}`);
        const before = logLines(MARK);
        const expected = [`zqhostile-full-${MARK}`, good, `zqhostile-link-${MARK}`];
        await withOwnSource(async (source) => {
            const found = names(source, 'zqhostile');
            assert(found.join() === expected.join(), `the folder lists ${found.join()}`);
        });
        await withOpenPopup(async (target) => {
            await searchFor(target, 'zqhostile', scriptId(good));
            assert(scriptIds(target).join() === expected.map(scriptId).join(), listed(target));
        });
        assert(logLines(MARK) === before && logLines('zqhostile') === 0, 'a log line names a script');
    });
}

// Section 10.14: nothing of a folder that any user may write is listed.
async function scriptsOpenFolder() {
    await withScriptFolder(async (folder) => {
        writeScript(`zqopen-${MARK}`);
        setMode(folder, 0o757);
        await withOwnSource(async (source) => {
            assert(names(source, 'zqopen').length === 0, 'a script of an open folder is listed');
        });
        setMode(folder, 0o755);
        await withOwnSource(async (source) => {
            assert(names(source, 'zqopen').length === 1, 'the script is not listed once the folder is closed');
        });
    });
}

// Section 10.13: of more than 200 files, the first 200 by name are read.
async function scriptsTooMany() {
    await withScriptFolder(async () => {
        for (let number = 1; number <= 205; number++) writeScript(`zqmany-${String(number).padStart(3, '0')}`);
        await withOwnSource(async (source) => {
            assert(names(source, 'zqmany-200').length === 1, 'the 200th file is not listed');
            for (const number of [201, 205]) assert(names(source, `zqmany-${number}`).length === 0, `file ${number} is listed`);
        });
    });
}

// Section 10.13: the type and size are those of the open stream, so a swapped file is held
// to them, and a file that grows while it is read is cut at the limit.
async function scriptsSwappedAndGrowing() {
    const { readScript } = await module('script-files');
    await withScriptFolder(async () => {
        for (const target of ['/dev/zero', '/dev/null']) {
            const name = `zqswap-${target.slice(5)}`;
            Gio.File.new_for_path(pathOf(name)).make_symbolic_link(target, null);
            await watching('read_bytes_async', null, async (reads) => {
                const read = await readScript(Gio.File.new_for_path(pathOf(name)), name, new Gio.Cancellable());
                assert(read.script === null && reads() === 0, `${target} was read ${reads()} times`);
            });
        }
        const grows = `zqgrow-${MARK}`;
        writeScript(grows);
        const append = (call) => {
            const stream = Gio.File.new_for_path(pathOf(grows)).append_to(Gio.FileCreateFlags.NONE, null);
            stream.write_all(new TextEncoder().encode('x'.repeat(2 * LIMIT_BYTES)), null);
            stream.close(null);
            return call();
        };
        await watching('read_bytes_async', append, async () => {
            await withOwnSource(async (source) => {
                assert(names(source, 'zqgrow').length === 0, 'a file that grew over the limit is listed');
            });
        });
    });
}

// Section 10.13: a file is read again only when it changed, and a changed one needs approval.
async function scriptsReadAgain() {
    const name = `zqcache-${MARK}.sh`;
    const first = text('# kompas.title: Zqcache Invented');
    await withScriptFolder(() =>
        withApproved({ [name]: first }, async () => {
            writeScript(name, first);
            const { ScriptSource } = await module('sources/scripts');
            const source = new ScriptSource(settings(), { run() {}, askApproval() {} });
            const opened = async () => {
                source.open(() => {});
                await source.reading;
                source.search('zqcache');
                const results = source.answer().results.map(({ item }) => `${item.name}|${item.description}`);
                source.close();
                return results.join();
            };
            try {
                await watching('read_bytes_async', null, async (reads) => {
                    const one = await opened();
                    assert(one === 'Zqcache Invented|null' && reads() > 0, `the first opening lists ${one}`);
                    const count = reads();
                    await opened();
                    assert(reads() === count, 'an unchanged file was read again');
                    writeScript(name, text('# kompas.title: Zqcache Changed'));
                    const changed = await opened();
                    assert(changed === `${name}|Needs approval`, `the changed script lists ${changed}`);
                });
            } finally {
                source.destroy();
            }
        }),
    );
}

// Section 10.13: an approved script is found by title, keywords and file name and shows its
// description; any other by file name only, with "Needs approval" and none of its settings.
async function scriptsApproved() {
    const yes = `zqfile-yes-${MARK}`;
    const no = `zqfile-no-${MARK}`;
    const settingsLines = (kind) => [`# kompas.title: Zqtitle ${kind} <b>&`, `# kompas.description: Zqdesc ${kind}`, `# kompas.keywords: zqword${kind}`];
    const [approved, other] = [text(...settingsLines('yes')), text(...settingsLines('no'))];
    await withScriptFolder(() =>
        withApproved({ [yes]: approved }, async () => {
            writeScript(yes, approved);
            writeScript(no, other);
            await withOpenPopup(async (target) => {
                for (const query of ['zqtitle yes', 'zqwordyes', 'zqfile-yes']) {
                    await searchFor(target, query, scriptId(yes));
                    assert(rowText(target, scriptId(yes), 'kompas-row-name') === 'Zqtitle yes <b>&', `${query}: the row has another name`);
                    assert(rowText(target, scriptId(yes), 'kompas-row-description') === 'Zqdesc yes', `${query}: the row has another description`);
                }
                await searchFor(target, 'zqfile-no', scriptId(no));
                assert(rowText(target, scriptId(no), 'kompas-row-name') === no, 'the row shows the title of an unapproved script');
                assert(rowText(target, scriptId(no), 'kompas-row-description') === 'Needs approval', 'the row lacks Needs approval');
                for (const query of ['zqtitle no', 'zqwordno', 'zqdesc']) {
                    target.setQuery(query);
                    await idle();
                    assert(!target.resultIds.includes(scriptId(no)), `${query} finds the unapproved script`);
                }
            });
        }),
    );
    assert(logLines(MARK) === 0 && logLines('Zqtitle') === 0, 'a log line holds a file name or title');
}

// Section 10.13, with section 5.10: the Scripts card stands after Snippets, holds at most 5, and each row
// has the terminal icon; two approved scripts with one title show their file names.
async function scriptsCard() {
    const shared = text('# kompas.title: Zqcard Same');
    await withScriptFolder(() =>
        withApproved({ 'zqcard-1': shared, 'zqcard-2': shared }, async () => {
            for (const number of [1, 2, 3, 4, 5, 6, 7]) writeScript(`zqcard-${number}`, number < 3 ? shared : text());
            await withSnippets([['card', 'Zqcard invented note', 'x']], () =>
                withOpenPopup(async (target) => {
                    await searchFor(target, 'zqcard', scriptId('zqcard-1'));
                    await waitFor('the snippet', () => target.resultIds.includes(snippetId('card')));
                    const ids = scriptIds(target);
                    assert(ids.length === 5, listed(target));
                    assert(target.resultIds.indexOf(snippetId('card')) < target.resultIds.indexOf(ids[0]), listed(target));
                    assert(target.resultIds.at(-1) === WEB_ID, listed(target));
                    const headings = findActors('kompas-group-name').map((label) => label.text);
                    assert(headings.join() === 'Snippets,Scripts,Web', `the headings are ${headings.join()}`);
                    for (const id of ids) {
                        const icon = childNamed(rowFor(target, id), 'kompas-row-icon');
                        assert(icon.gicon.to_string().includes(ICON), `the icon is ${icon.gicon.to_string()}`);
                    }
                    const line = rowText(target, scriptId('zqcard-2'), 'kompas-row-description');
                    assert(line === 'zqcard-2', `a shared title shows ${line}`);
                }),
            );
        }),
    );
}

function actionLabels() {
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label').text);
}

// Section 10.13, with section 10.14: Enter on a script that needs approval asks the preferences
// for its dialog and runs nothing, and an approved one offers Run, Set Alias and Set Hotkey.
async function scriptsNeedApproval() {
    const contents = text('true');
    await passDisplay(Gio.DBus.session);
    const watched = settings();
    const written = [];
    const id = watched.connect('changed::prefs-request', () => written.push(watched.get_value('prefs-request').recursiveUnpack()));
    // GSettings reports changes of a key only once it was read.
    watched.get_value('prefs-request');
    try {
        await withScriptFolder(() =>
            withStandIn(null, (standIn) =>
                withApproved({ 'zqrun-yes': contents }, async () => {
                    writeScript('zqrun-yes', contents);
                    writeScript('zqrun-no', contents);
                    await withKeyboard(async (keyboard) => {
                        await withOpenPopup(async (target) => {
                            await searchFor(target, 'zqrun-no', scriptId('zqrun-no'));
                            await selectResult(keyboard, target, scriptId('zqrun-no'));
                            assert(childNamed(rowFor(target, scriptId('zqrun-no')), 'kompas-row-actions') === null, 'an unapproved script has an actions button');
                            tapKey(keyboard, Clutter.KEY_Return);
                            await waitFor('the popup to close', () => !target.isOpen);
                            const [kind, result, name] = written[0] ?? [];
                            assert(kind === 'script' && result === scriptId('zqrun-no') && name === 'zqrun-no', `the request is ${written[0]}`);
                            await waitFor('the preferences window', () => prefsWindows().length > 0, PREFS_LIMIT_MS);
                            await closePrefsWindows();
                        });
                        await withOpenPopup(async (target) => {
                            await searchFor(target, 'zqrun-yes', scriptId('zqrun-yes'));
                            await selectResult(keyboard, target, scriptId('zqrun-yes'));
                            tapKey(keyboard, Clutter.KEY_Tab);
                            await waitFor('the action list', () => actionLabels().length > 0);
                            assert(actionLabels().join() === 'Run,Set Alias…,Set Hotkey…', actionLabels().join());
                            tapKey(keyboard, Clutter.KEY_Escape);
                        });
                    });
                    assert(standIn.calls().length === 0, 'a script that needs approval started');
                }),
            ),
        );
    } finally {
        watched.disconnect(id);
        await closePrefsWindows();
    }
}

// Section 10.14, with section 10.10: a hotkey of a script that needs approval says so. It asks
// the preferences for nothing, so no key press opens what can approve.
async function scriptsHotkeyUnapproved() {
    const name = 'zqhot-no';
    // With the popup closed, the run itself finds that the file has changed (section 10.15).
    const fake = await startSystemd();
    try {
        await withScriptFolder(async () => {
            writeScript(name);
            // A stale entry: the name is known, and the file has changed since.
            await withSetting(settings(), 'scripts', new GLib.Variant('a(ss)', [[name, '0'.repeat(64)]]), async () => {
                await withOpenPopup(async (target) => {
                    await searchFor(target, name, scriptId(name));
                });
                await withHotkeys([[1, scriptId(name), name, J]], async () => {
                    const before = settings().get_value('prefs-request').print(true);
                    await withKeyboard(async (keyboard) => {
                        await withOsd(NEEDS_MESSAGE, ICON, () => {
                            pressHotkey(keyboard, J);
                        });
                    });
                    await idle();
                    assert(settings().get_value('prefs-request').print(true) === before, 'the hotkey asked the preferences');
                    assert(prefsWindows().length === 0, 'the hotkey opened a preferences window');
                });
            });
        });
    } finally {
        fake.stop();
    }
}

// Section 10.13, with section 10.10: a name in the setting resolves with the popup closed, with
// its title once the folder was read; any other does not.
async function scriptsResolveClosed() {
    const name = 'zqresolve';
    const contents = text('# kompas.title: Zqresolve Title');
    await withScriptFolder(() =>
        withApproved({ [name]: contents }, async () => {
            writeScript(name, contents);
            writeScript('zqresolve-no', contents);
            const { ScriptSource } = await module('sources/scripts');
            const source = new ScriptSource(settings(), { run() {}, askApproval() {} });
            try {
                assert(source.resolve(scriptId('zqresolve-no')) === null, 'an unapproved script resolved');
                assert(source.resolve(snippetId(name)) === null, 'another kind of id resolved');
                const unread = source.resolve(scriptId(name))?.item;
                assert(unread?.name === name && unread.actions[0] === 'run-script', 'the name did not resolve before a read');
                source.open(() => {});
                await source.reading;
                source.close();
                const item = source.resolve(scriptId(name))?.item;
                assert(item?.name === 'Zqresolve Title' && item.kind === 'script', `resolved ${item?.name}`);
            } finally {
                source.destroy();
            }
        }),
    );
}

// Section 4.2, with section 10.13: a popup that closes during a read of the folder reads no more of it,
// and the source says nothing new.
async function scriptsCloseDuringRead() {
    await withScriptFolder(async () => {
        for (const number of [1, 2, 3]) writeScript(`zqclose-${number}`);
        const { ScriptSource } = await module('sources/scripts');
        const source = new ScriptSource(settings(), { run() {}, askApproval() {} });
        let changes = 0;
        try {
            const close = (call) => {
                source.close();
                return call();
            };
            await watching('read_bytes_async', close, async (reads) => {
                source.open(() => changes++);
                await source.reading;
                assert(reads() === 1 && changes === 0, `${reads()} reads and ${changes} changes after close`);
            });
        } finally {
            source.destroy();
        }
        // The popup itself, closed in the tick it opens in.
        const target = requirePopup();
        await watching('read_bytes_async', null, async (reads) => {
            target.open();
            target.close();
            await withOwnSource(async () => {});
            // The own source's three files take two reads each; the popup's read added none.
            assert(!target.isOpen && reads() === 6, `${reads()} reads after the popup closed`);
        });
    });
}

// Section 4.2, with section 4.1: disable() during a read ends it; no further file is opened.
async function scriptsDisableDuringRead() {
    await withScriptFolder(async () => {
        for (const number of [1, 2, 3]) writeScript(`zqdisable-${number}`);
        const before = kompasLogLines('scripts:');
        let closed = 0;
        const disable = (call, args) => {
            assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
            waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE).then(() => {
                assert(args[2].is_cancelled(), 'the read is not cancelled');
                call();
            }, logError);
        };
        const prototype = Gio.InputStream.prototype;
        const original = prototype.close_async;
        prototype.close_async = function (...args) {
            closed += 1;
            return original.apply(this, args);
        };
        try {
            await watching('read_bytes_async', disable, async (reads) => {
                requirePopup().open();
                await waitFor('the file to be closed', () => closed > 0);
                for (let turn = 0; turn < 20; turn++) await idle();
                assert(reads() === 1 && closed === 1, `${reads()} reads of ${closed} files`);
                assert(popup() === null, 'the popup stayed');
            });
        } finally {
            prototype.close_async = original;
            Main.extensionManager.enableExtension(KOMPAS_UUID);
            await waitFor('Kompas to become active again', () => kompas().state === ExtensionState.ACTIVE);
        }
        assert(kompasLogLines('scripts:') === before, 'a cancelled read is logged');
        assert(popup(), 'the popup did not come back');
    });
}

export const scriptChecks = [
    ['scripts-hostile-folder', scriptsHostileFolder],
    ['scripts-open-folder', scriptsOpenFolder],
    ['scripts-too-many', scriptsTooMany],
    ['scripts-swapped-and-growing', scriptsSwappedAndGrowing],
    ['scripts-read-again', scriptsReadAgain],
    ['scripts-approved', scriptsApproved],
    ['scripts-card', scriptsCard],
    ['scripts-need-approval', scriptsNeedApproval],
    ['scripts-hotkey-unapproved', scriptsHotkeyUnapproved],
    ['scripts-resolve-closed', scriptsResolveClosed],
    ['scripts-close-during-read', scriptsCloseDuringRead],
    ['scripts-disable-during-read', scriptsDisableDuringRead],
];
