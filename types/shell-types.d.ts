import type Clutter from 'gi://Clutter';
import type Shell from 'gi://Shell';

// Narrows shell functions that @girs/gnome-shell types as `any`.
// TODO(#26): report each narrowing upstream and drop it once fixed there.
declare module 'resource:///org/gnome/shell/ui/main.js' {
    // NOTE: js/ui/main.js at GNOME Shell 51.2: pushModal returns the
    // Clutter.Grab that popModal takes, and params only reads actionMode.
    export function pushModal(
        actor: Clutter.Actor,
        params?: { actionMode?: Shell.ActionMode },
    ): Clutter.Grab;
    export function popModal(grab: Clutter.Grab, timestamp?: number): void;
}
