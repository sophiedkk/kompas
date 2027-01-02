// A script folder of invented scripts and their approval, for checks (docs/architecture.md
// section 13.2).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { startSystemd, withStandIn } from './fake-systemd.js';
import { assert, kompas, settings, withKeyboard, withSetting } from './helpers.js';
import { J, pressHotkey, withHotkeys } from './hotkey-helpers.js';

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

export function module(name) {
    return import(`${kompas().dir.get_uri()}/${name}.js`);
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

// In every title, file name and text a check makes, so a log line with one shows.
export const MARK = 'zzscript';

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
