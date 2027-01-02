// Why a script did not run, as the shell's OSD (docs/architecture.md section 10.15). No
// message names the script, so none holds text of yours.

import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { showOsd } from './osd.js';

/** The icon of a script's rows and messages (section 10.13). */
export const SCRIPT_ICON = 'utilities-terminal-symbolic';

export type ScriptProblem =
    | 'needs-approval'
    | 'not-executable'
    | 'still-running'
    | 'too-many'
    | 'no-manager'
    | 'typing'
    | 'failed';

function label(problem: ScriptProblem): string {
    switch (problem) {
        case 'needs-approval':
            return _('This script needs approval in Kompas Preferences');
        case 'not-executable':
            return _('This script is not executable');
        case 'still-running':
            return _('This script is still running');
        case 'too-many':
            return _('Wait for another script to finish');
        case 'no-manager':
            return _('Running a script needs the systemd user manager');
        case 'typing':
            return _('The script did not ask for text, because you are typing');
        case 'failed':
            return _('The script failed');
    }
}

export function tellScriptProblem(problem: ScriptProblem): void {
    showOsd(Gio.ThemedIcon.new(SCRIPT_ICON), label(problem));
}
