import type GLib from 'gi://GLib';

import * as DateUtils from 'resource:///org/gnome/shell/misc/dateUtils.js';

// NOTE: formatTimeSpan in js/misc/dateUtils.js (tag 51.2) words a time span, translated with
// plural forms. docs/architecture.md section 4.7: a shell without it costs the words alone.
/** How long ago `date` is, in the shell's words, or null when the shell has none. */
export function timeSpan(date: GLib.DateTime): string | null {
    const format: unknown = DateUtils.formatTimeSpan;
    return typeof format === 'function' ? DateUtils.formatTimeSpan(date) : null;
}
