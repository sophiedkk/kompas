import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { dbusErrorName } from './dbus.js';
import { CodedError, errorCode } from './error-code.js';
import { enumerate, nextFiles, readUpTo } from './gio-files.js';
import { warn } from './lib/log.js';
import { firstLine, OUTPUT_BYTES, OUTPUT_RUNS } from './lib/script-output.js';
import {
    ALL_SCRIPT_UNITS,
    type CopyFolder,
    runArguments,
    scriptUnit,
    scriptUnitPattern,
    staleCopies,
} from './lib/script-run.js';
import { cleanText, parseApprovals } from './lib/scripts.js';
import { SCRIPTS_KEY } from './lib/settings.js';
import { copiesFolder, makeCopy, removeCopy, type ScriptCopy } from './script-copy.js';
import { readScriptToRun, scriptsFolder, type ScriptToRun } from './script-files.js';
import { tellScriptProblem } from './script-messages.js';
import { ScriptNotifications } from './script-notification.js';
import type { AskingScript } from './sources/script-text.js';
import { runningUnits, stopUnit, stopUnitAndForget } from './script-units.js';

// How many folders of copies one call to the enumerator asks for.
const FOLDER_BATCH = 100;

/** What came of asking for a script's text: the view opened, you type there, or it can't. */
export type AskOutcome = 'opened' | 'typing' | 'failed';

/** A script whose output Kompas waits for. */
interface Shown {
    readonly unit: string;
    readonly process: Gio.Subprocess;
}

/** A run that has a copy and is about to start. */
interface Prepared extends ScriptCopy {
    readonly unit: string;
    readonly title: string;
    readonly output: boolean;
}

function exited(process: Gio.Subprocess, cancellable: Gio.Cancellable): Promise<void> {
    return new Promise((resolve, reject) => {
        process.wait_async(cancellable, (_source, result) => {
            try {
                process.wait_finish(result);
                resolve();
            } catch (error: unknown) {
                reject(new CodedError(errorCode(error)));
            }
        });
    });
}

function runtimeFolder(): string {
    const folder = GLib.getenv('XDG_RUNTIME_DIR');
    if (folder === null) throw new CodedError('no XDG_RUNTIME_DIR');
    return folder;
}

async function copyFolders(parent: Gio.File, cancellable: Gio.Cancellable): Promise<CopyFolder[]> {
    const enumerator = await enumerate(parent, 'standard::name,time::modified', cancellable);
    try {
        const folders: CopyFolder[] = [];
        for (;;) {
            const infos = await nextFiles(enumerator, FOLDER_BATCH, cancellable);
            if (infos.length === 0) return folders;
            for (const info of infos)
                folders.push({
                    name: info.get_name(),
                    modified: info.get_attribute_uint64('time::modified'),
                });
        }
    } finally {
        enumerator.close_async(GLib.PRIORITY_DEFAULT, null, null);
    }
}

// NOTE: docs/architecture.md section 10.15: a copy goes with its unit, and this takes the
// ones that a start Kompas did not see to its end left behind.
async function removeOldCopies(cancellable: Gio.Cancellable): Promise<void> {
    const parent = copiesFolder(runtimeFolder());
    // No script ran yet in this login.
    if (!GLib.file_test(parent, GLib.FileTest.IS_DIR)) return;
    const folders = await copyFolders(Gio.File.new_for_path(parent), cancellable);
    if (folders.length === 0) return;
    const units = await runningUnits(ALL_SCRIPT_UNITS, cancellable);
    cancellable.set_error_if_cancelled();
    const now = GLib.get_real_time() / GLib.USEC_PER_SEC;
    for (const name of staleCopies(folders, units, now))
        removeCopy(GLib.build_filenamev([parent, name]));
}

/**
 * Runs approved scripts as services of the systemd user manager (docs/architecture.md section
 * 10.15). It lives as long as Kompas is enabled; `destroy()` stops what it waits for.
 */
export class ScriptRunner {
    readonly #settings: Gio.Settings;
    readonly #askText: (script: AskingScript) => AskOutcome;
    readonly #folder = scriptsFolder();
    // One for every run, from the first read to the start.
    readonly #cancellable = new Gio.Cancellable();
    // The file names of the scripts that are starting, and of those whose output Kompas waits for.
    readonly #marks = new Set<string>();
    readonly #shown = new Set<Shown>();
    readonly #notifications = new ScriptNotifications();

    /** `askText` opens the view that asks for a script's text, unless you type in the popup. */
    constructor(settings: Gio.Settings, askText: (script: AskingScript) => AskOutcome) {
        this.#settings = settings;
        this.#askText = askText;
        removeOldCopies(this.#cancellable).catch((error: unknown) => {
            if (!this.#cancellable.is_cancelled())
                warn(`scripts: removing old copies failed: ${errorCode(error)}`);
        });
    }

    /**
     * Runs the script `fileName` when the bytes it has now are approved, with `text` as its
     * first argument, and says so when it does not run. A script that asks for text and gets
     * null is not run: the view that asks opens instead.
     */
    run(fileName: string, text: string | null): void {
        // NOTE: docs/architecture.md section 10.15: the mark is set before the first await, so
        // a second press finds it.
        if (this.#marks.has(fileName)) {
            tellScriptProblem('still-running');
            return;
        }
        this.#marks.add(fileName);
        this.#start(fileName, text)
            .catch((error: unknown) => {
                if (this.#cancellable.is_cancelled()) return;
                // A code only: a name or a path is the user's own.
                warn(`scripts: a run failed: ${errorCode(error)}`);
                tellScriptProblem('failed');
            })
            .finally(() => {
                this.#marks.delete(fileName);
            });
    }

    destroy(): void {
        this.#cancellable.cancel();
        for (const { unit, process } of this.#shown) {
            stopUnitAndForget(unit);
            process.force_exit();
        }
        this.#shown.clear();
        this.#marks.clear();
        this.#notifications.destroy();
    }

    // NOTE: docs/architecture.md section 10.15: the cancellable is checked after every await,
    // so nothing starts after disable().
    async #start(fileName: string, text: string | null): Promise<void> {
        const cancellable = this.#cancellable;
        const digest = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, fileName, -1);
        if (digest === null) throw new CodedError('no checksum');
        const units = await this.#unitsOf(digest);
        if (units === null || cancellable.is_cancelled()) return;
        if (units.length > 0) {
            tellScriptProblem('still-running');
            return;
        }
        const script = await readScriptToRun(this.#folder, fileName, cancellable);
        if (cancellable.is_cancelled()) return;
        if (script === 'not-executable') {
            tellScriptProblem('not-executable');
            return;
        }
        if (script === null || this.#approval(fileName) !== script.checksum) {
            tellScriptProblem('needs-approval');
            return;
        }
        // NOTE: docs/architecture.md section 10.13: a script that asks never runs without its
        // text, so this is the last guard before a start.
        if (script.settings.hint !== null && text === null) {
            this.#ask(script, script.settings.hint);
            return;
        }
        await this.#launch(digest, script, text);
    }

    #ask({ fileName, settings }: ScriptToRun, hint: string): void {
        const title = settings.title ?? cleanText(fileName);
        const outcome = this.#askText({ fileName, title, hint });
        if (outcome !== 'opened') tellScriptProblem(outcome);
    }

    // The running units of a script, or null after saying that no user manager answers.
    async #unitsOf(digest: string): Promise<string[] | null> {
        try {
            return await runningUnits(scriptUnitPattern(digest), this.#cancellable);
        } catch (error: unknown) {
            if (this.#cancellable.is_cancelled()) return null;
            warn(`scripts: no answer from the systemd user manager: ${dbusErrorName(error)}`);
            tellScriptProblem('no-manager');
            return null;
        }
    }

    #approval(fileName: string): string | undefined {
        const value: unknown = this.#settings.get_value(SCRIPTS_KEY).deepUnpack();
        return parseApprovals(value).get(fileName);
    }

    // No await up to the spawn, so no disable() and no fifth script can come in between.
    async #launch(digest: string, script: ScriptToRun, text: string | null): Promise<void> {
        const { fileName, bytes, settings } = script;
        const output = settings.message;
        if (output && this.#shown.size >= OUTPUT_RUNS) {
            tellScriptProblem('too-many');
            return;
        }
        const runId = GLib.uuid_string_random().replaceAll('-', '');
        const prepared: Prepared = {
            ...makeCopy({ runtimeDir: runtimeFolder(), runId, fileName, bytes }),
            unit: scriptUnit(digest, runId),
            title: settings.title ?? cleanText(fileName),
            output,
        };
        const process = this.#spawn(prepared, text);
        if (output) await this.#follow(prepared, process);
        else await this.#started(prepared, process);
    }

    #spawn({ unit, folder, copy, output }: Prepared, text: string | null): Gio.Subprocess {
        // NOTE: docs/architecture.md section 10.15: systemd-run's error output would go to the
        // journal. Its standard input is /dev/null without STDIN_PIPE (g_subprocess_new).
        const pipe = output ? Gio.SubprocessFlags.STDOUT_PIPE : Gio.SubprocessFlags.STDOUT_SILENCE;
        try {
            return Gio.Subprocess.new(
                runArguments({ unit, folder, copy, text, output }),
                pipe | Gio.SubprocessFlags.STDERR_SILENCE,
            );
        } catch (error: unknown) {
            removeCopy(folder);
            throw error;
        }
    }

    // A script that only runs: systemd-run returns once it started, and fails when it did not.
    async #started({ folder }: Prepared, process: Gio.Subprocess): Promise<void> {
        await exited(process, this.#cancellable);
        if (this.#cancellable.is_cancelled() || process.get_successful()) return;
        removeCopy(folder);
        tellScriptProblem('failed');
    }

    async #follow(prepared: Prepared, process: Gio.Subprocess): Promise<void> {
        const shown = { unit: prepared.unit, process };
        this.#shown.add(shown);
        try {
            await this.#show(prepared, process);
        } catch (error: unknown) {
            // A failed read leaves the script running with nobody to stop it.
            if (!this.#cancellable.is_cancelled()) this.#stop(shown);
            throw error;
        } finally {
            this.#shown.delete(shown);
        }
    }

    #stop({ unit, process }: Shown): void {
        stopUnit(unit);
        process.force_exit();
    }

    // NOTE: docs/architecture.md section 10.15: the output is read in parts, one byte past the
    // limit at most, and a run that failed shows none of it.
    async #show(prepared: Prepared, process: Gio.Subprocess): Promise<void> {
        const { unit, folder, title } = prepared;
        const cancellable = this.#cancellable;
        const stream = process.get_stdout_pipe();
        if (stream === null) throw new CodedError('no output pipe');
        const bytes = await readUpTo(stream, OUTPUT_BYTES + 1, cancellable);
        if (cancellable.is_cancelled()) return;
        const passed = bytes.length > OUTPUT_BYTES;
        if (passed) this.#stop({ unit, process });
        await exited(process, cancellable);
        if (cancellable.is_cancelled()) return;
        if (passed || !process.get_successful()) {
            // A start that failed made no unit that would remove the copy.
            removeCopy(folder);
            this.#notifications.show(title, _('The script failed'));
            return;
        }
        const line = firstLine(bytes);
        if (line !== null) this.#notifications.show(title, line);
    }
}
