// Script approval in the preferences, for checks (docs/architecture.md section 13.2).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { assert, kompas, settings, waitFor, withSetting, CLIENT_LIMIT_MS } from './helpers.js';
import { withStandInKeyboard } from './prefs-helpers.js';
import { text, withScriptFolder, writeScript } from './script-helpers.js';

const CLIENT_APP = 'local.kompas.Scripts';

export const LIMIT_BYTES = 64 * 1024;

export const checksum = (contents) => GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, contents, -1);

export function record(entries) {
    return new GLib.Variant('a(ss)', entries);
}

// Runs `body` with the setting at `entries`, and puts back what it held before.
export function withRecord(entries, body) {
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

export function clientWindows() {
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

// Asks the client for its state until `wanted` holds, and returns it.
export async function waitForClient(client, what, wanted) {
    const deadline = GLib.get_monotonic_time() + CLIENT_LIMIT_MS * 1000;
    for (;;) {
        const state = await client.ask('state');
        if (wanted(state)) return state;
        assert(GLib.get_monotonic_time() < deadline, `timed out waiting for ${what}: ${JSON.stringify(state).slice(0, 2000)}`);
    }
}

// Opens the dialog of the row titled `title`.
export async function openDialog(client, title) {
    await client.ask('activate', title);
    return waitForClient(client, 'the dialog', (state) => state.dialog !== null && state.focus !== null);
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
