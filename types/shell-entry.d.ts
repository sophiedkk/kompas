// @girs/gnome-shell 51.0.1 ships no types for js/ui/shellEntry.js. This declares the part
// Kompas calls, read from that file at GNOME Shell tag 51.2.
// TODO(#26): drop this file once @girs/gnome-shell types the module.
declare module 'resource:///org/gnome/shell/ui/shellEntry.js' {
    import type Clutter from 'gi://Clutter';
    import type Shell from 'gi://Shell';
    import type St from 'gi://St';

    /** The Copy and Paste menu that `addContextMenu` stores as `entry.menu`. */
    export interface EntryMenu {
        readonly actor: Clutter.Actor;
        readonly isOpen: boolean;
        open(params?: { animate?: boolean }): boolean;
        close(params?: { animate?: boolean }): boolean;
    }

    export function addContextMenu(
        entry: St.Entry,
        params?: { actionMode?: Shell.ActionMode },
    ): void;
}
