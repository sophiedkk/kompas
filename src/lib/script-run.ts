// How a script runs (docs/architecture.md section 10.15), as text alone: the names of its
// copy and unit, and the arguments of `systemd-run`.

const UNIT_PREFIX = 'kompas-script-';
const NAME_DIGITS = 16;
// A day, as the backstop of a script that only runs, and the limit of one that shows output.
const RUN_SECONDS = 86400;
const OUTPUT_SECONDS = 30;
// How long a script that shows output has to end after the stop signal, before it is killed.
const OUTPUT_STOP_SECONDS = 5;
// How old a copy without a running unit is before it is removed.
const STALE_SECONDS = 60;
const RUN_ID = /^[0-9a-f]{32}$/u;
const EXTENSION = /\.([A-Za-z0-9]{1,10})$/u;
// NOTE: systemd-run reads quotes, backslashes, `$` and `%` in a property's command line
// (systemd.service(5)), so a folder with one of them is refused. Our own design.
const PLAIN_PATH = /^(?:\/[A-Za-z0-9_.+-]+)+$/u;

/** The states in which a unit's script may still run (section 10.15). */
export const RUNNING_STATES = ['active', 'activating', 'reloading', 'deactivating'];

/** The unit pattern of every script. */
export const ALL_SCRIPT_UNITS = `${UNIT_PREFIX}*.service`;

/** The name of the copy of `fileName`: `script`, with an extension of 1 to 10 ASCII characters. */
export function copyName(fileName: string): string {
    const extension = EXTENSION.exec(fileName)?.[1];
    return extension === undefined ? 'script' : `script.${extension}`;
}

// NOTE: docs/architecture.md section 10.15: a digest of the file name, because a unit name
// reaches the journal.
function unitStart(nameDigest: string): string {
    return `${UNIT_PREFIX}${nameDigest.slice(0, NAME_DIGITS)}-`;
}

/** The unit of one run of the script whose file name has the SHA-256 `nameDigest`. */
export function scriptUnit(nameDigest: string, runId: string): string {
    return `${unitStart(nameDigest)}${runId}.service`;
}

/** The pattern of every unit of the script whose file name has the SHA-256 `nameDigest`. */
export function scriptUnitPattern(nameDigest: string): string {
    return `${unitStart(nameDigest)}*.service`;
}

/** True for the name of a folder that holds the copy of a run. */
export function isRunId(name: string): boolean {
    return RUN_ID.test(name);
}

/** One folder with a copy, and when it changed last, in seconds since the epoch. */
export interface CopyFolder {
    readonly name: string;
    readonly modified: number;
}

/** The folders of copies that no unit of `units` runs and that are more than a minute old. */
export function staleCopies(
    folders: readonly CopyFolder[],
    units: readonly string[],
    now: number,
): string[] {
    return folders
        .filter(({ name, modified }) => isRunId(name) && now - modified > STALE_SECONDS)
        .filter(({ name }) => !units.some((unit) => unit.endsWith(`-${name}.service`)))
        .map(({ name }) => name);
}

/** One run: its unit, the folder of its copy, and what the script gets and shows. */
export interface Run {
    readonly unit: string;
    readonly folder: string;
    /** The path of the copy, in `folder`. */
    readonly copy: string;
    /** The script's first argument, or null for a script that does not ask for text. */
    readonly text: string | null;
    /** True for a script that shows one line of its output. */
    readonly output: boolean;
}

function modeArguments(output: boolean): string[] {
    // NOTE: docs/architecture.md section 10.15; systemd.kill(5) for KillMode= and
    // systemd.service(5) for TimeoutStopSec=, which a script that only runs leaves as it is.
    return output
        ? [
              '--wait',
              '--pipe',
              '--property=KillMode=control-group',
              `--property=RuntimeMaxSec=${String(OUTPUT_SECONDS)}`,
              `--property=TimeoutStopSec=${String(OUTPUT_STOP_SECONDS)}`,
          ]
        : [
              '--property=StandardOutput=null',
              '--property=StandardError=null',
              '--property=KillMode=process',
              `--property=RuntimeMaxSec=${String(RUN_SECONDS)}`,
          ];
}

/**
 * The command that starts `run` as a transient service (section 10.15). Throws for a folder
 * whose path systemd would not take as it stands.
 */
export function runArguments({ unit, folder, copy, text, output }: Run): string[] {
    if (!PLAIN_PATH.test(folder))
        throw new Error('the folder of the copy has a character that systemd reads');
    // NOTE: systemd-run(1): after `--` nothing is an option, and --expand-environment=no
    // keeps `$` in the command line as it is.
    return [
        'systemd-run',
        '--user',
        '--quiet',
        `--unit=${unit}`,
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
        ...modeArguments(output),
        '--',
        copy,
        ...(text === null ? [] : [text]),
    ];
}
