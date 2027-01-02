import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { monitorToUse } from './lib/monitor.js';

// The monitor of the last popup or hotkey, which the messages of its actions use (section
// 5.3). An index alone, so disable() has nothing of it to release.
let kept: number | null = null;

/** The kept monitor, or the primary one when none is kept or the kept one is gone. */
export function keptMonitorIndex(): number {
    const { monitors, primaryIndex } = Main.layoutManager;
    return kept !== null && monitors[kept] !== undefined ? kept : primaryIndex;
}

/** The monitor of `keptMonitorIndex`, or null without any monitor. */
export function keptMonitor(): (typeof Main.layoutManager.monitors)[number] | null {
    return Main.layoutManager.monitors[keptMonitorIndex()] ?? null;
}

/**
 * Chooses the monitor you work on and keeps it: on each opening of the popup, on
 * `monitors-changed` and for a hotkey. Call it before a grab moves the key focus. False
 * without any monitor.
 */
export function chooseMonitor(): boolean {
    // TODO(#26): @girs types focus_window as non-null, but it is NULL without a focus.
    const window = global.display.focus_window as typeof global.display.focus_window | null;
    kept = monitorToUse({
        // False from the start of its closing animation, unlike `visible` (section 5.3).
        overviewOpen: Main.overview.visibleTarget,
        focused: window?.get_monitor() ?? -1,
        pointer: global.display.get_current_monitor(),
        primary: Main.layoutManager.primaryIndex,
        count: Main.layoutManager.monitors.length,
    });
    return kept !== null;
}
