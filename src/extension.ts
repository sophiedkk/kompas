import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { logLine } from './lib/log.js';

export default class KompasExtension extends Extension {
    override enable(): void {
        console.log(logLine('enabled'));
    }

    override disable(): void {
        console.log(logLine('disabled'));
    }
}
