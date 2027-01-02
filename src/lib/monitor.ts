/** What decides the monitor Kompas shows on (docs/architecture.md section 5.3). */
export interface MonitorFacts {
    readonly overviewOpen: boolean;
    /** The monitor of the focused window, or -1 without one. */
    readonly focused: number;
    /** The monitor the pointer is on. */
    readonly pointer: number;
    readonly primary: number;
    /** How many monitors there are. */
    readonly count: number;
}

// NOTE: docs/architecture.md section 5.3: meta_window_get_monitor (src/core/window.c, Mutter
// 51.2) gives -1 for a window on no monitor. Following the focus first is our own design.
/** The index of the monitor you work on, or null without any monitor. */
export function monitorToUse(facts: MonitorFacts): number | null {
    const { overviewOpen, focused, pointer, primary, count } = facts;
    if (count === 0) return null;
    const working = focused === -1 ? pointer : focused;
    const index = overviewOpen ? primary : working;
    return index >= 0 && index < count ? index : primary;
}
