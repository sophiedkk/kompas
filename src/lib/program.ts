// NOTE: Desktop Entry Specification 1.5, section 7: arguments are separated by spaces and
// may be double-quoted, with backslash escaping `"`, `` ` ``, `$` and `\` inside quotes.
function splitExec(commandline: string): string[] {
    const args: string[] = [];
    let current = '';
    let inArg = false;
    let quoted = false;
    for (let i = 0; i < commandline.length; i++) {
        const char = commandline.charAt(i);
        if (quoted) {
            if (char === '\\' && i + 1 < commandline.length) {
                i++;
                current += commandline.charAt(i);
            } else if (char === '"') {
                quoted = false;
            } else {
                current += char;
            }
        } else if (char === '"') {
            quoted = true;
            inArg = true;
        } else if (char === ' ' || char === '\t') {
            if (inArg) args.push(current);
            current = '';
            inArg = false;
        } else {
            current += char;
            inArg = true;
        }
    }
    if (inArg) args.push(current);
    return args;
}

function basename(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
}

const SHELLS = new Set(['sh', 'bash', 'dash', 'zsh', 'fish']);
const FLATPAK_COMMAND = '--command=';
const ENV_VALUE_OPTIONS = new Set(['-u', '-C', '--unset', '--chdir']);

/**
 * The name of the program a desktop file's `Exec` line runs, for matching (docs/architecture.md
 * section 6.1). Looks through `env` and `flatpak run --command=`, and gives null for a shell
 * script or a Flatpak app without `--command=`, whose program name says nothing about the app.
 */
// eslint-disable-next-line complexity -- a short pure parser of Exec lines, each branch covered in program.test.ts
export function programName(commandline: string | null): string | null {
    if (commandline === null) return null;
    const args = splitExec(commandline);
    let i = 0;
    while (i < args.length && basename(args[i] ?? '') === 'env') {
        i++;
        for (let arg = args[i]; arg !== undefined && /^-|=/.test(arg); arg = args[i]) {
            // NOTE: env(1), GNU coreutils 9.11: -u and -C take the next argument, and
            // -S packs the command into one string, which this reader does not split.
            if (arg.startsWith('-S') || arg.startsWith('--split-string')) return null;
            i += ENV_VALUE_OPTIONS.has(arg) ? 2 : 1;
        }
    }
    const program = args[i];
    if (program === undefined) return null;
    const name = basename(program);
    if (SHELLS.has(name)) return null;
    if (name === 'flatpak') {
        const command = args.find((arg) => arg.startsWith(FLATPAK_COMMAND));
        return command === undefined
            ? null
            : basename(command.slice(FLATPAK_COMMAND.length)) || null;
    }
    return name === '' ? null : name;
}
