import type Gio from 'gi://Gio';

/**
 * Lets go of settings that Kompas created; nothing may read them afterwards. Call it for each
 * one: left to the garbage collector, it can freeze the process (docs/architecture.md section
 * 4.2).
 */
export function releaseSettings(...released: readonly (Gio.Settings | null)[]): void {
    for (const settings of released) settings?.run_dispose();
}
