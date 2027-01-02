// The Scripts group of the preferences and its approval dialog (docs/architecture.md section
// 10.14). Every name and text here is invented. The group runs in a Gtk client of its own,
// kompas-scripts-client.js, which the checks drive with real keys; one check goes the whole
// way from the popup through the real preferences window.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { closeAfterDialog, dialogDrawn, focusedPrefsWindow, windowUndimmed, withStandInKeyboard } from './alias-checks.js';
import {
    PREFS_LIMIT_MS,
    assert,
    closePrefsWindows,
    idle,
    kompas,
    logLines,
    passDisplay,
    prefsWindows,
    searchFor,
    selectResult,
    sendKey,
    settings,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withSetting,
} from './helpers.js';
import { saveScreenshot } from './screenshot-checks.js';
import { pathOf, run, scriptId, scriptsPath, setMode, text, withScriptFolder, writeScript } from './script-checks.js';

const CLIENT_APP = 'local.kompas.Scripts';
const CLIENT_LIMIT_MS = 30000;
const LIMIT_BYTES = 64 * 1024;
const MARK = 'zzscript';
const NOT_EXECUTABLE_OR_EMPTY = 'Add a script to the folder and make it executable';

const checksum = (contents) => GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, contents, -1);
const approvals = () => settings().get_value('scripts').deepUnpack();

function record(entries) {
    return new GLib.Variant('a(ss)', entries);
}

// Runs `body` with the setting at `entries`, and puts back what it held before.
function withRecord(entries, body) {
    return withSetting(settings(), 'scripts', record(entries), body);
}

// Starts the client and returns how to ask it, and how to end it.
function startClient(environment = {}) {
    const launcher = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    });
    const variables = { WAYLAND_DISPLAY: GLib.getenv('WAYLAND_DISPLAY'), GSK_RENDERER: 'cairo', GTK_A11Y: 'none', ...environment };
    for (const [name, value] of Object.entries(variables)) launcher.setenv(name, value, true);
    const script = GLib.build_filenamev([GLib.get_user_data_dir(), 'kompas-scripts-client.js']);
    const process = launcher.spawnv(['gjs', '-m', script, kompas().dir.get_path()]);
    const output = new Gio.DataInputStream({ base_stream: process.get_stdout_pipe() });
    let errors = '';
    const errorStream = new Gio.DataInputStream({ base_stream: process.get_stderr_pipe() });
    const readErrors = () => {
        errorStream.read_line_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
            const [line] = errorStream.read_line_finish_utf8(result);
            if (line === null) return;
            errors += `${line}\n`;
            readErrors();
        });
    };
    readErrors();
    const send = (command, argument) => {
        const line = `${JSON.stringify([command, argument ?? null])}\n`;
        process.get_stdin_pipe().write_all(new TextEncoder().encode(line), null);
    };
    const ask = (command, argument) => {
        send(command, argument);
        return new Promise((resolve, reject) => {
            let limit = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CLIENT_LIMIT_MS, () => {
                limit = 0;
                process.force_exit();
                reject(new Error(`the scripts client did not answer ${command}: ${errors}`));
                return GLib.SOURCE_REMOVE;
            });
            output.read_line_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
                if (limit !== 0) GLib.source_remove(limit);
                const [line] = output.read_line_finish_utf8(result);
                if (line === null) reject(new Error(`the scripts client ended at ${command}: ${errors}`));
                else resolve(JSON.parse(line));
            });
        }).then((answer) => {
            assert(!answer.error, `${command}: ${answer.error}`);
            return answer;
        });
    };
    const end = async () => {
        send('quit');
        await new Promise((resolve) => process.wait_async(null, resolve));
        await waitFor('the client window to close', () => clientWindows().length === 0);
    };
    return { ask, end, errors: () => errors };
}

function clientWindows() {
    return global
        .get_window_actors()
        .map((actor) => actor.meta_window)
        .filter((window) => window.get_wm_class() === CLIENT_APP);
}

// Runs `body` with the client, its window focused and a keyboard for it.
export async function withClient(body, environment) {
    await withStandInKeyboard(async (keyboard) => {
        const client = startClient(environment);
        try {
            await client.ask('state');
            await waitFor('the client window', () => clientWindows().length === 1, CLIENT_LIMIT_MS);
            const [window] = clientWindows();
            window.activate(global.get_current_time());
            await waitFor('the client to take the focus', () => global.display.focus_window === window);
            await waitForClient(client, 'the window to be active', (state) => state.active);
            await body(client, keyboard);
        } finally {
            await client.end();
        }
    });
}

// Writes the files and then starts the client, which reads them as it opens.
function writeFirst(write, body) {
    write();
    return withClient(body);
}

// Asks the client for its state until `wanted` holds, and returns it.
async function waitForClient(client, what, wanted) {
    const deadline = GLib.get_monotonic_time() + CLIENT_LIMIT_MS * 1000;
    for (;;) {
        const state = await client.ask('state');
        if (wanted(state)) return state;
        assert(GLib.get_monotonic_time() < deadline, `timed out waiting for ${what}: ${JSON.stringify(state).slice(0, 2000)}`);
    }
}

function chord(keyboard, modifier, keyval) {
    sendKey(keyboard, modifier, Clutter.KeyState.PRESSED);
    tapKey(keyboard, keyval);
    sendKey(keyboard, modifier, Clutter.KeyState.RELEASED);
}

// Presses Tab until the widget named `name` has the focus.
async function tabTo(client, keyboard, name) {
    let state = await client.ask('state');
    for (let step = 0; state.focus !== name; step++) {
        assert(step < 6, `Tab does not reach ${name}, the focus is on ${state.focus}`);
        const before = state.focus;
        tapKey(keyboard, Clutter.KEY_Tab);
        state = await waitForClient(client, 'the focus to move', (next) => next.focus !== before);
    }
}

// Opens the dialog of the row titled `title`.
async function openDialog(client, title) {
    await client.ask('activate', title);
    return waitForClient(client, 'the dialog', (state) => state.dialog !== null && state.focus !== null);
}

// Goes to the end of the text with the keyboard alone, and waits until Approve works.
async function scrollToEnd(client, keyboard) {
    await tabTo(client, keyboard, 'kompas-script-text');
    chord(keyboard, Clutter.KEY_Control_L, Clutter.KEY_End);
    return waitForClient(client, 'Approve to work', (state) => state.dialog.approve);
}

async function pressApprove(client, keyboard) {
    await tabTo(client, keyboard, 'kompas-script-approve');
    tapKey(keyboard, Clutter.KEY_space);
    return waitForClient(client, 'the dialog to close', (state) => state.dialog === null);
}

const subtitles = (state) => state.rows.map((row) => [row.title, row.subtitle]);

// A file that another user owns: a root script of the system, or, for a run as root, as in
// CI's container, a file given to another user.
function writeForeignScript(name) {
    if (new Gio.Credentials().get_unix_user() === 0) {
        writeScript(name);
        run(`chown 65534 ${GLib.shell_quote(pathOf(name))}`);
        return;
    }
    const [, bytes] = GLib.file_get_contents('/usr/bin/ldd');
    assert(bytes[0] === 0x23 && bytes[1] === 0x21 && bytes.length < LIMIT_BYTES, '/usr/bin/ldd is no short script');
    Gio.File.new_for_path(pathOf(name)).make_symbolic_link('/usr/bin/ldd', null);
}

// Section 10.14: a row for each file with its state, or the reason why it cannot run.
async function scriptsPrefsStates() {
    await withScriptFolder(async (folder) => {
        const approved = text('echo approved');
        writeScript('zq-approved', approved);
        writeScript('zq-changed', text('echo changed'));
        writeScript('zq-large', `#!${'x'.repeat(LIMIT_BYTES)}`);
        writeScript('zq-plain', text(), 0o644);
        writeScript('zq-program', 'no interpreter line\n');
        writeScript('zq-open', text(), 0o757);
        writeScript('zq-\u202Ename', text());
        writeScript('.zq-hidden', text());
        writeForeignScript('zq-foreign');
        run(`sh -c 'printf "#!/bin/sh\\n\\0" >"$0/zq-nul"; printf "#!/bin/sh\\n\\377\\n" >"$0/zq-latin"; chmod 755 "$0/zq-nul" "$0/zq-latin"' ${GLib.shell_quote(folder)}`);
        run(`sh -c 'f="$0/zq-bytes-$(printf "\\377")"; printf "#!/bin/sh\\n" >"$f"; chmod 755 "$f"' ${GLib.shell_quote(folder)}`);
        await withRecord(
            [
                ['zq-approved', checksum(approved)],
                ['zq-changed', '0'.repeat(64)],
                ['zq-gone', '0'.repeat(64)],
            ],
            () =>
                withClient(async (client) => {
                    const state = await client.ask('state');
                    const expected = [
                        ['zq-approved', 'Approved'],
                        ['zq-bytes-\uFFFD (invalid encoding)', 'Cannot run: its name has a control or direction character, or is not UTF-8'],
                        ['zq-changed', 'Changed since you approved it'],
                        ['zq-foreign', 'Cannot run: another user owns it'],
                        ['zq-large', 'Cannot run: it is larger than 64 KiB'],
                        ['zq-latin', 'Cannot run: it is not UTF-8 text'],
                        ['zq-nul', 'Cannot run: it holds a NUL character'],
                        ['zq-open', 'Cannot run: any user can change it'],
                        ['zq-program', 'Cannot run: it does not start with #!'],
                        ['zq-⟨U+202E⟩name', 'Cannot run: its name has a control or direction character, or is not UTF-8'],
                        ['zq-gone', 'The file is missing'],
                    ];
                    assert(JSON.stringify(subtitles(state)) === JSON.stringify(expected), `the rows are ${JSON.stringify(subtitles(state))}`);
                    const offered = state.rows.filter((row) => row.activatable || row.remove).map((row) => `${row.title} ${row.remove ? 'remove' : 'review'}`);
                    assert(offered.join() === 'zq-approved remove,zq-changed review,zq-gone remove', `the rows offer ${offered.join()}`);
                    // Section 9.2: a button in a row is named after that row's item.
                    const removeName = state.rows.find((row) => row.title === 'zq-approved').removeName;
                    assert(removeName === 'Remove Approval of zq-approved', `the remove button is named ${removeName}`);
                    for (const words of ['already runs as you', 'not the programs it calls or the files it reads'])
                        assert(state.description.includes(words), `the description lacks "${words}"`);
                }),
        );
    });
}

// Section 10.14: an approval whose file is missing, no file or not executable is listed with
// what is wrong, and can be taken back.
async function scriptsPrefsLost() {
    const contents = text('echo zq');
    const names = ['zq-dir', 'zq-gone', 'zq-plain'];
    await withScriptFolder((folder) =>
        withRecord(names.map((name) => [name, checksum(contents)]), () =>
            writeFirst(() => {
                writeScript('zq-plain', contents, 0o644);
                run(`mkdir -- ${GLib.shell_quote(pathOf('zq-dir'))}`);
            }, async (client) => {
                const rows = (what, expected) =>
                    waitForClient(client, what, (state) => JSON.stringify(subtitles(state)) === JSON.stringify(expected));
                const lost = [
                    ['zq-dir', 'The file is missing'],
                    ['zq-gone', 'The file is missing'],
                    ['zq-plain', 'Cannot run: it is not executable'],
                ];
                const state = await rows('the lost approvals', lost);
                assert(state.rows.every((row) => row.remove && !row.activatable), 'a row offers more than removal');
                setMode(pathOf('zq-plain'), 0o755);
                await rows('the executable file', [['zq-plain', 'Approved'], ...lost.slice(0, 2)]);
                setMode(pathOf('zq-plain'), 0o644);
                await rows('the lost approval again', lost);
                await client.ask('remove', 'zq-plain');
                await rows('the row to go', lost.slice(0, 2));
                assert(approvals().map(([name]) => name).join() === 'zq-dir,zq-gone', 'another approval went');
                run(`rm -rf -- ${GLib.shell_quote(folder)}`);
                await client.ask('refocus');
                await rows('the rows without a folder', lost.slice(0, 2));
                await client.ask('remove', 'zq-gone');
                await client.ask('remove', 'zq-dir');
                await rows('no row', [['No Scripts', NOT_EXECUTABLE_OR_EMPTY]]);
                assert(approvals().length === 0, 'an approval stayed');
            }),
        ),
    );
}

// Section 4.7, with section 10.14: a file that cannot be checked is said, without a log line
// that names it.
async function scriptsPrefsLostUnread() {
    await withScriptFolder(() =>
        withRecord([], () =>
            withClient(async (client) => {
                await client.ask('failQuery', 'zq-unchecked');
                await waitForClient(client, 'the row', (state) => state.rows[0]?.subtitle === 'Kompas cannot read it' && state.rows[0].remove);
                assert(!client.errors().includes('zq-unchecked'), 'the log names a script');
            }),
        ),
    );
}

// The numbers stand beside the first visual line of each stored line in sight, and beside no
// other line; the lines a stored line wraps into stand in from it. A number stands at the top
// of its line, and a character of a fallback font can start a few pixels below that.
const beside = ({ y }, text) => text !== undefined && text.y - y >= 0 && text.y - y < 4;

function assertNumbered(dialog, lines) {
    const firsts = dialog.visual.filter(({ first, line }) => first && line <= lines);
    const right = dialog.numbers.length === firsts.length && dialog.numbers.every((drawn, index) => drawn.number === firsts[index].line && beside(drawn, firsts[index]));
    assert(right, `the numbers are ${JSON.stringify(dialog.numbers)} and the lines ${JSON.stringify(firsts)}`);
    assert(dialog.gutterX === 0 && dialog.gutterWidth > 0, `the gutter is at ${dialog.gutterX}, ${dialog.gutterWidth} wide`);
}

const numbered = (client, what, wanted) =>
    waitForClient(client, what, ({ dialog }) => {
        const first = dialog.visual.find((visual) => visual.first);
        return wanted(dialog) && first !== undefined && dialog.numbers.some((drawn) => beside(drawn, first));
    });

// Section 10.14: a comment that wraps before a command that looks like its end has one number,
// and a line that mixes scripts gives a warning. Right-to-left lines are numbered the same way,
// and so is a right-to-left session.
async function scriptsPrefsLineNumbers() {
    const long = `# Zq invented words about a folder that does not exist, ${'and more of them '.repeat(8)}rm -rf ~/zq-invented`;
    const hebrew = `# ${'\u05E9\u05DC\u05D5\u05DD '.repeat(40)}`;
    const contents = text(long, 'echo "zq done"', hebrew, 'echo p\u0430ypal', '');
    const sessions = [
        ['scripts-dialog-line-numbers', {}],
        ['scripts-dialog-line-numbers-rtl', { ZQ_RTL: '1' }],
    ];
    for (const [picture, environment] of sessions) {
        await withScriptFolder(() =>
            withRecord([], () => {
                writeScript('zq-numbers', contents);
                return withClient(async (client) => {
                    await openDialog(client, 'zq-numbers');
                    const { dialog } = await numbered(client, 'the numbers', (shown) => shown.approve);
                    assert(dialog.rtlSession === 'ZQ_RTL' in environment, 'the session has another direction');
                    assertNumbered(dialog, 6);
                    assert(dialog.mixed && dialog.rightToLeft, 'a warning is missing');
                    assert(dialog.numbers.map(({ number }) => number).join() === '1,2,3,4,5,6', 'not every line is numbered');
                    const ofLine = (line) => dialog.visual.filter((visual) => visual.line === line);
                    const [first, ...wrapped] = ofLine(2);
                    assert(wrapped.length > 0 && wrapped.every(({ x }) => x > first.x), `line 2 wraps to ${JSON.stringify(ofLine(2))}`);
                    assert(ofLine(4).length > 1, 'the right-to-left line does not wrap');
                    if (GLib.getenv('KOMPAS_TEST_SCREENSHOTS')) {
                        await idle();
                        await saveScreenshot(clientWindows()[0].get_compositor_private(), picture);
                    }
                }, environment);
            }),
        );
    }
}

// Section 10.14: a file that arrives or changes while the window is open shows in its row.
async function scriptsPrefsWatches() {
    await withScriptFolder(() =>
        withRecord([], () =>
            withClient(async (client) => {
                assert(!client.errors().includes('watching the folder failed'), 'the folder has no monitor; are the inotify instances all in use?');
                writeScript('zq-new');
                await waitForClient(client, 'the new file', (state) => state.rows.some((row) => row.title === 'zq-new' && row.subtitle === 'New, needs approval' && row.activatable));
                run(`rm -- ${GLib.shell_quote(pathOf('zq-new'))}`);
                await waitForClient(client, 'the file to go', (state) => state.rows[0]?.title === 'No Scripts');
            }),
        ),
    );
}

// Section 10.14: a folder that is missing, empty or open to every user.
async function scriptsPrefsFolderStates() {
    const placeholder = async (client, title, subtitle) => {
        await waitForClient(client, `the row "${title}"`, (state) => state.rows.length === 1 && state.rows[0].title === title && state.rows[0].subtitle === subtitle);
    };
    await withScriptFolder(async (folder) => {
        writeScript('zq-open-folder');
        setMode(folder, 0o757);
        await withClient(async (client) => {
            await placeholder(client, 'Kompas Runs Nothing From This Folder', 'Any user can change the folder');
            setMode(folder, 0o755);
            run(`rm -rf -- ${GLib.shell_quote(folder)}`);
            await client.ask('refocus');
            await placeholder(client, 'No Scripts', NOT_EXECUTABLE_OR_EMPTY);
        });
    });
}

// Section 10.14: Open Folder makes the folder for you alone and opens it; a file in its place
// is said in a toast.
async function scriptsPrefsOpenFolder() {
    const opened = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-file-opened']);
    const folder = Gio.File.new_for_path(scriptsPath());
    const [, mime] = GLib.spawn_command_line_sync('xdg-mime query default inode/directory');
    assert(new TextDecoder().decode(mime).trim() === 'kompas-file-handler.desktop', 'a folder would open in a real file manager');
    await withScriptFolder(async () => {
        run(`rm -rf -- ${GLib.shell_quote(folder.get_path())}`);
        await withClient(async (client) => {
            await client.ask('folder');
            await waitFor('the folder to be opened', () => GLib.file_test(opened, GLib.FileTest.EXISTS));
            const info = folder.query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null);
            const mode = info.get_attribute_uint32('unix::mode') & 0o777;
            assert(mode === 0o700, `the folder has mode ${mode.toString(8)}`);
            run(`rm -rf -- ${GLib.shell_quote(folder.get_path())}`);
            GLib.file_set_contents(folder.get_path(), 'in the way');
            await client.ask('folder');
            await waitForClient(client, 'the toast', (state) => state.toasts.includes('The folder cannot be opened'));
        });
    });
    Gio.File.new_for_path(opened).delete(null);
}

// Section 10.14: Cancel has the focus, Enter as the dialog opens approves nothing, and Approve
// works only after the end was in view, also when thousands of blank lines stand before it.
async function scriptsPrefsApproveAtEnd() {
    const contents = `#!/bin/sh\n${'\n'.repeat(3000)}echo ${MARK}-at-the-end\n`;
    await withScriptFolder(() =>
        withRecord([], () =>
            writeFirst(() => {
                writeScript('zq-long', contents);
            }, async (client, keyboard) => {
                let state = await openDialog(client, 'zq-long');
                const { dialog } = state;
                assert(state.focus === 'kompas-script-cancel', `the focus is on ${state.focus}`);
                assert(!dialog.approve && dialog.pending, 'Approve works before the end was in view');
                assert(!dialog.editable && dialog.monospace && dialog.text === contents, 'the dialog does not show the text');
                // Section 10.14: a screen reader follows the caret to read the text line by line.
                assert(dialog.caret, 'the script text shows no caret');
                assert(dialog.facts === '3002 lines\nAsks for no text and shows no output', `the facts are ${dialog.facts}`);
                tapKey(keyboard, Clutter.KEY_Return);
                state = await waitForClient(client, 'Enter to close the dialog', (next) => next.dialog === null);
                assert(approvals().length === 0, 'Enter as the dialog opened approved');
                await openDialog(client, 'zq-long');
                // A page down shows more, but not the end.
                await tabTo(client, keyboard, 'kompas-script-text');
                chord(keyboard, Clutter.KEY_Shift_L, Clutter.KEY_Tab);
                tapKey(keyboard, Clutter.KEY_Tab);
                await tabTo(client, keyboard, 'kompas-script-text');
                tapKey(keyboard, Clutter.KEY_Page_Down);
                state = await waitForClient(client, 'a page down', (next) => next.dialog.scrolled > 0);
                assert(!state.dialog.approve, 'Approve works after one page');
                state = await scrollToEnd(client, keyboard);
                assert(!state.dialog.pending, 'the dialog still says why Approve does not work');
                state = await numbered(client, 'the numbers at the end', (shown) => shown.numbers.at(-1)?.number === 3002);
                assertNumbered(state.dialog, 3002);
                await pressApprove(client, keyboard);
                assert(JSON.stringify(approvals()) === JSON.stringify([['zq-long', checksum(contents)]]), `approved ${JSON.stringify(approvals())}`);
                await waitForClient(client, 'the row to say so', (next) => next.rows.some((row) => row.subtitle === 'Approved' && row.remove));
            }),
        ),
    );
    assert(logLines(MARK) === 0, 'a log line holds the text or a name');
}

// Section 10.14: a text that fits needs no scrolling, and what it asks for and shows is said.
async function scriptsPrefsFits() {
    const contents = text('# kompas.text: Zq invented words', '# kompas.output: message', 'echo "$1"');
    await withScriptFolder(() =>
        withRecord([['zq-other', '1']], () =>
            writeFirst(() => {
                writeScript('zq-short', contents);
            }, async (client, keyboard) => {
                await openDialog(client, 'zq-short');
                const state = await waitForClient(client, 'Approve to work', (next) => next.dialog.approve);
                assert(state.dialog.scrolled === 0 && !state.dialog.pending, 'the text does not fit');
                assert(state.dialog.facts === '4 lines\nAsks you for text: Zq invented words\nShows one line of its output', `the facts are ${state.dialog.facts}`);
                assert(![state.dialog.rightToLeft, state.dialog.mixed, state.dialog.encoding, state.dialog.lookAlikes].includes(true), 'a warning shows');
                assert(state.focus === 'kompas-script-cancel', `the focus moved to ${state.focus}`);
                tapKey(keyboard, Clutter.KEY_Return);
                await waitForClient(client, 'Enter to close the dialog', (next) => next.dialog === null);
                assert(approvals().length === 1, 'Enter approved');
                await openDialog(client, 'zq-short');
                await waitForClient(client, 'Approve to work', (next) => next.dialog.approve);
                await pressApprove(client, keyboard);
                // Another program's entry stays.
                const expected = [['zq-other', '1'], ['zq-short', checksum(contents)]];
                assert(JSON.stringify(approvals()) === JSON.stringify(expected), `approved ${JSON.stringify(approvals())}`);
            }),
        ),
    );
}

// Section 10.14, with section 5.2: with a large font the text no longer fits, and the keyboard
// still reaches its end.
async function scriptsPrefsLargeFont() {
    const contents = text(...Array.from({ length: 14 }, (_, line) => `echo zq line ${line}`));
    const desktop = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    await withScriptFolder(() =>
        withRecord([], () =>
            withSetting(desktop, 'text-scaling-factor', new GLib.Variant('d', 2), () =>
                writeFirst(() => {
                    writeScript('zq-large-font', contents);
                }, async (client, keyboard) => {
                    const state = await openDialog(client, 'zq-large-font');
                    assert(!state.dialog.approve, 'the text fits, so this check shows nothing');
                    await scrollToEnd(client, keyboard);
                    const end = await numbered(client, 'the numbers', (shown) => shown.numbers.at(-1)?.number === 15);
                    assertNumbered(end.dialog, 15);
                    await pressApprove(client, keyboard);
                    assert(approvals().length === 1, 'nothing was approved');
                }),
            ),
        ),
    );
}

// Section 10.14: a character that hides or reorders text shows as its code point, marked, and
// right-to-left letters give a warning.
async function scriptsPrefsDeceptive() {
    const contents = '#!/bin/sh\r\n# \u202Egnp.exe\u202C\u200B\necho \u05D0 \u2028\u3164 <b>&amp;\n';
    const shown = '#!/bin/sh⟨U+000D⟩\n# ⟨U+202E⟩gnp.exe⟨U+202C⟩⟨U+200B⟩\necho \u05D0 ⟨U+2028⟩⟨U+3164⟩ <b>&amp;\n';
    await withScriptFolder(() =>
        withRecord([], () =>
            writeFirst(() => {
                writeScript('zq-deceptive\u200B', contents);
            }, async (client) => {
                const { dialog } = await openDialog(client, 'zq-deceptive⟨U+200B⟩');
                assert(dialog.text === shown, `the dialog shows ${JSON.stringify(dialog.text)}`);
                assert(dialog.marks.join() === '⟨U+000D⟩,⟨U+202E⟩,⟨U+202C⟩⟨U+200B⟩,⟨U+2028⟩⟨U+3164⟩', `marked: ${dialog.marks.join()}`);
                assert(dialog.rightToLeft, 'no warning for right-to-left letters');
                assert(!dialog.mixed, 'a warning for mixed scripts shows');
                assert(dialog.name === 'zq-deceptive⟨U+200B⟩' && dialog.facts.startsWith('3 lines\n'), `${dialog.name}, ${dialog.facts}`);
            }),
        ),
    );
}

// Section 10.14: punctuation that only looks plain is marked as it is, and an encoding line, a
// letter of another style and the marks each give their text.
async function scriptsPrefsLookAlikes() {
    const contents = '#!/usr/bin/env python3\n# coding: unicode_escape\n\uFF03 \u2019zq\u2019\u00A0\u{1D68C}p\n';
    await withScriptFolder(() =>
        withRecord([], () =>
            writeFirst(() => {
                writeScript('zq-alike', contents);
            }, async (client) => {
                await openDialog(client, 'zq-alike');
                const { dialog } = await waitForClient(client, 'the whole dialog', (state) => state.dialog.approve);
                assert(dialog.text === contents, `the dialog shows ${JSON.stringify(dialog.text)}`);
                assert(dialog.marks.join() === '\uFF03,\u2019,\u2019\u00A0', `marked: ${JSON.stringify(dialog.marks)}`);
                assert(dialog.encoding && dialog.lookAlikes && dialog.mixed, 'a text is missing');
                if (GLib.getenv('KOMPAS_TEST_SCREENSHOTS')) {
                    await idle();
                    await saveScreenshot(clientWindows()[0].get_compositor_private(), 'scripts-dialog-look-alikes');
                }
            }),
        ),
    );
}

// Section 10.14: a file of 64 KiB in one line, of characters that each get a mark, still opens.
async function scriptsPrefsLongLine() {
    const contents = `#!/bin/sh\n${'\u200B'.repeat(21000)}${'a\u0001'.repeat(600)}\n`;
    await withScriptFolder(() =>
        withRecord([], () =>
            writeFirst(() => {
                writeScript('zq-one-line', contents);
            }, async (client, keyboard) => {
                const state = await openDialog(client, 'zq-one-line');
                assert(state.dialog.text.includes('⟨U+200B⟩') && !state.dialog.approve, 'the long line is not shown, or fits');
                await scrollToEnd(client, keyboard);
            }),
        ),
    );
}

// Section 10.14: the checksum is that of the bytes shown, so a file that changes before you
// press Approve asks again; so does one changed byte, and an older version.
async function scriptsPrefsChangedFile() {
    const first = text('echo zq one');
    const second = text('echo zq two');
    const row = (state) => state.rows.find((candidate) => candidate.title === 'zq-swap')?.subtitle;
    await withScriptFolder(() =>
        withRecord([], () =>
            writeFirst(() => {
                writeScript('zq-swap', first);
            }, async (client, keyboard) => {
                await openDialog(client, 'zq-swap');
                writeScript('zq-swap', second);
                let state = await waitForClient(client, 'Approve to work', (next) => next.dialog.approve);
                assert(state.dialog.text === first, 'the shown text changed');
                await pressApprove(client, keyboard);
                assert(JSON.stringify(approvals()) === JSON.stringify([['zq-swap', checksum(first)]]), 'another text was approved');
                await waitForClient(client, 'the change', (next) => row(next) === 'Changed since you approved it');
                writeScript('zq-swap', first);
                await client.ask('refocus');
                await waitForClient(client, 'the approved bytes', (next) => row(next) === 'Approved');
                writeScript('zq-swap', `${first} `);
                await client.ask('refocus');
                await waitForClient(client, 'one more byte', (next) => row(next) === 'Changed since you approved it');
                writeScript('zq-swap', second);
                await openDialog(client, 'zq-swap');
                await waitForClient(client, 'Approve to work', (next) => next.dialog.approve);
                await pressApprove(client, keyboard);
                writeScript('zq-swap', first);
                await client.ask('refocus');
                await waitForClient(client, 'the older version', (next) => row(next) === 'Changed since you approved it');
            }),
        ),
    );
}

// Section 10.14, with section 10.10: a request opens one dialog, for the last one asked; a file
// that is gone, refused or named with a path opens none and says why.
async function scriptsPrefsRequests() {
    await withScriptFolder(() =>
        withRecord([], () =>
            writeFirst(() => {
                writeScript('zq-one');
                writeScript('zq-two');
                writeScript('zq-bad', 'no interpreter line\n');
                GLib.file_set_contents(GLib.build_filenamev([scriptsPath(), '..', 'zq-outside']), text());
                setMode(GLib.build_filenamev([scriptsPath(), '..', 'zq-outside']), 0o755);
            }, async (client) => {
                const refused = async (fileName, toast) => {
                    const count = (await client.ask('state')).toasts.length;
                    await client.ask('review', fileName);
                    const state = await waitForClient(client, `the toast for ${fileName}`, (next) => next.toasts.length === count + 1);
                    assert(state.toasts.at(-1) === toast && state.dialog === null, `${fileName}: ${state.toasts.at(-1)}`);
                };
                for (const fileName of ['zq-gone', '../zq-outside', '..', '', 'zq-one/../zq-two'])
                    await refused(fileName, 'This script is not in the folder');
                await refused('zq-bad', 'Cannot run: it does not start with #!');
                await client.ask('review', 'zq-one');
                await waitForClient(client, 'the first dialog', (state) => state.dialog?.name === 'zq-one');
                await client.ask('review', 'zq-two');
                const state = await waitForClient(client, 'the second dialog', (next) => next.dialog?.name === 'zq-two');
                assert(state.dialogs === 1 && state.focus === 'kompas-script-cancel', `${state.dialogs} dialogs, focus on ${state.focus}`);
            }),
        ),
    );
    Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_config_dir(), 'kompas', 'zq-outside'])).delete(null);
}

// Section 10.14: an approval can be taken back, Undo restores it but never replaces a newer
// one, and the rows follow what another program writes.
async function scriptsPrefsRemove() {
    const contents = text('echo zq');
    const own = [['zq-mine', checksum(contents)]];
    await withScriptFolder(() =>
        withRecord(own, () =>
            writeFirst(() => {
                writeScript('zq-mine', contents);
            }, async (client) => {
                const row = (subtitle) => waitForClient(client, `"${subtitle}"`, (state) => state.rows[0]?.subtitle === subtitle);
                await row('Approved');
                await client.ask('remove', 'zq-mine');
                assert(approvals().length === 0, 'the approval stayed');
                await row('New, needs approval');
                assert((await client.ask('state')).toasts.at(-1) === 'Approval removed', 'no toast');
                await client.ask('undo');
                await row('Approved');
                await client.ask('remove', 'zq-mine');
                await row('New, needs approval');
                settings().set_value('scripts', record([['zq-mine', '2'.repeat(64)]]));
                await row('Changed since you approved it');
                await client.ask('undo');
                assert(approvals()[0][1] === '2'.repeat(64), 'Undo took back a newer approval');
                // Two entries for one name, as only another tool writes: the first counts.
                settings().set_value('scripts', record([...own, ['zq-mine', '3']]));
                await row('Approved');
            }),
        ),
    );
}

// Section 4.7, with section 10.14: a file or a folder that cannot be read is said or logged,
// without a name.
async function scriptsPrefsReadFails() {
    await withScriptFolder(() =>
        withRecord([], () =>
            writeFirst(() => {
                writeScript('zq-unread');
            }, async (client) => {
                await client.ask('failReads');
                await waitForClient(client, 'the toast', (state) => state.toasts.includes('Kompas cannot read this script') && state.dialog === null);
                writeScript('zq-unread', text('echo zq'));
                await client.ask('refocus');
                await waitForClient(client, 'the row to say so', (state) => state.rows[0]?.subtitle === 'Kompas cannot read it' && !state.rows[0].activatable);
                await client.ask('failFolder');
                await waitFor('the failure in the log', () => client.errors().includes('[Kompas] scripts: reading the folder failed'));
                assert(!client.errors().includes('zq-unread'), 'the log names a script');
            }),
        ),
    );
}

// Section 4.7, with section 10.14: without a monitor of the folder the group still lists the
// files and follows the setting, and the log says so.
async function scriptsPrefsNoMonitor() {
    const contents = text('echo zq');
    await withScriptFolder(() =>
        withRecord([], () =>
            withClient(
                async (client) => {
                    writeScript('zq-unwatched', contents);
                    settings().set_value('scripts', record([['zq-unwatched', checksum(contents)]]));
                    await waitForClient(client, 'the row', (state) => state.rows[0]?.subtitle === 'Approved');
                    await waitFor('the failure in the log', () => client.errors().includes('[Kompas] scripts: watching the folder failed'));
                },
                { ZQ_NO_MONITOR: '1' },
            ),
        ),
    );
}

const approved = (name) => approvals().some(([fileName]) => fileName === name);

// Section 10.14, with section 10.13: Enter on a script that needs approval opens its dialog in
// the preferences. Enter there approves nothing; the keyboard alone scrolls and approves.
async function scriptsApproveFromPopup() {
    const contents = text(...Array.from({ length: 60 }, (_, line) => `echo zq line ${line}`));
    const name = 'zq-from-popup';
    await passDisplay(Gio.DBus.session);
    await withScriptFolder(() =>
        withRecord([], () =>
            withStandInKeyboard(async (standIn) => {
                writeScript(name, contents);
                const openFromPopup = async () => {
                    await withOpenPopup(async (target) => {
                        await searchFor(target, name, scriptId(name));
                        await withKeyboard(async (keyboard) => {
                            await selectResult(keyboard, target, scriptId(name));
                            tapKey(keyboard, Clutter.KEY_Return);
                        });
                        await waitFor('the popup to close', () => !target.isOpen);
                    });
                    await waitFor('the preferences window', () => prefsWindows().length > 0, PREFS_LIMIT_MS);
                    await focusedPrefsWindow();
                    await dialogDrawn();
                };
                // The shell cannot see when the window takes keys, so a press is sent again.
                const pressUntil = (what, done, press) => {
                    let next = 0;
                    return waitFor(
                        what,
                        () => {
                            if (done()) return true;
                            if (GLib.get_monotonic_time() > next) {
                                next = GLib.get_monotonic_time() + 2_000_000;
                                press();
                            }
                            return false;
                        },
                        PREFS_LIMIT_MS,
                    );
                };
                try {
                    await openFromPopup();
                    tapKey(standIn, Clutter.KEY_Return);
                    await idle();
                    await windowUndimmedAfter(standIn);
                    assert(approvals().length === 0, 'Enter as the dialog opened approved');
                    await pressUntil('the approval', () => approved(name), () => {
                        // A new request replaces the dialog, so each try starts from Cancel.
                        const entry = ['script', scriptId(name), name, Date.now()];
                        settings().set_value('prefs-request', new GLib.Variant('(sssx)', entry));
                        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                            tapKey(standIn, Clutter.KEY_Tab);
                            chord(standIn, Clutter.KEY_Control_L, Clutter.KEY_End);
                            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                                chord(standIn, Clutter.KEY_Shift_L, Clutter.KEY_Tab);
                                tapKey(standIn, Clutter.KEY_space);
                                return GLib.SOURCE_REMOVE;
                            });
                            return GLib.SOURCE_REMOVE;
                        });
                    });
                    assert(JSON.stringify(approvals()) === JSON.stringify([[name, checksum(contents)]]), `approved ${JSON.stringify(approvals())}`);
                } finally {
                    await closeAfterDialog();
                }
                await withOpenPopup(async (target) => {
                    await searchFor(target, name, scriptId(name));
                    await withKeyboard((keyboard) => selectResult(keyboard, target, scriptId(name)));
                });
            }),
        ),
    );
    await closePrefsWindows();
}

// Enter on the focused Cancel closes the dialog, which leaves the window undimmed.
async function windowUndimmedAfter(keyboard) {
    let next = GLib.get_monotonic_time() + 2_000_000;
    const retry = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
        if (GLib.get_monotonic_time() > next) {
            next = GLib.get_monotonic_time() + 2_000_000;
            tapKey(keyboard, Clutter.KEY_Return);
        }
        return GLib.SOURCE_CONTINUE;
    });
    try {
        await windowUndimmed();
    } finally {
        GLib.source_remove(retry);
    }
}

// Section 10.14: the group with a file in every state, and the dialog of an ordinary and of a
// deceptive script, in the light and dark styles. `save` writes the picture of an actor.
export async function scriptPrefsPictures(save) {
    const ordinary = text(
        '# kompas.title: Add to Groceries',
        '# kompas.description: Adds a line to the list',
        '# kompas.text: What to add',
        '# kompas.output: message',
        'set -eu',
        'printf \'%s\\n\' "$1" >>"$HOME/Documents/groceries.txt"',
        'echo "Added $1"',
    );
    const deceptive = text('# Sorts the photos \u202E#gnp.stoohp\u202C', 'echo "sort"\u200B', '# \u05D0\u05D1\u05D2', ...Array(40).fill(''), 'rm -rf "$HOME/invented"');
    await withScriptFolder(async () => {
        writeScript('add-groceries.sh', ordinary);
        writeScript('backup-notes.sh', text('echo backup'));
        writeScript('sort-photos.sh', deceptive);
        writeScript('compiled-tool', 'no interpreter line\n');
        writeScript('shared-helper.sh', text(), 0o757);
        writeScript('large-export.sh', `#!${'x'.repeat(LIMIT_BYTES)}`);
        await withRecord(
            [
                ['add-groceries.sh', '0'.repeat(64)],
                ['backup-notes.sh', checksum(text('echo backup'))],
            ],
            async () => {
                for (const scheme of ['light', 'dark']) {
                    await withClient(
                        async (client) => {
                            const shoot = async (name) => {
                                await client.ask('state');
                                const actor = global.get_window_actors().find((candidate) => candidate.meta_window.get_wm_class() === CLIENT_APP);
                                await save(actor, `${name}-${scheme}`);
                            };
                            await shoot('scripts-group');
                            for (const [title, name] of [
                                ['add-groceries.sh', 'scripts-dialog'],
                                ['sort-photos.sh', 'scripts-dialog-deceptive'],
                            ]) {
                                await openDialog(client, title);
                                // The dialog animates in.
                                const opened = GLib.get_monotonic_time();
                                await waitFor('the dialog to be drawn', () => GLib.get_monotonic_time() > opened + 600_000);
                                await shoot(name);
                                await client.ask('close');
                                await waitForClient(client, 'the dialog to close', (state) => state.dialog === null);
                            }
                        },
                        { ADW_DEBUG_COLOR_SCHEME: scheme === 'dark' ? 'prefer-dark' : 'prefer-light' },
                    );
                }
            },
        );
    });
}

export const scriptPrefsChecks = [
    ['scripts-prefs-states', scriptsPrefsStates],
    ['scripts-prefs-lost', scriptsPrefsLost],
    ['scripts-prefs-lost-unread', scriptsPrefsLostUnread],
    ['scripts-prefs-line-numbers', scriptsPrefsLineNumbers],
    ['scripts-prefs-watches', scriptsPrefsWatches],
    ['scripts-prefs-folder-states', scriptsPrefsFolderStates],
    ['scripts-prefs-open-folder', scriptsPrefsOpenFolder],
    ['scripts-prefs-approve-at-end', scriptsPrefsApproveAtEnd],
    ['scripts-prefs-fits', scriptsPrefsFits],
    ['scripts-prefs-large-font', scriptsPrefsLargeFont],
    ['scripts-prefs-deceptive', scriptsPrefsDeceptive],
    ['scripts-prefs-look-alikes', scriptsPrefsLookAlikes],
    ['scripts-prefs-long-line', scriptsPrefsLongLine],
    ['scripts-prefs-changed-file', scriptsPrefsChangedFile],
    ['scripts-prefs-requests', scriptsPrefsRequests],
    ['scripts-prefs-remove', scriptsPrefsRemove],
    ['scripts-prefs-read-fails', scriptsPrefsReadFails],
    ['scripts-prefs-no-monitor', scriptsPrefsNoMonitor],
    ['scripts-approve-from-popup', scriptsApproveFromPopup],
];
