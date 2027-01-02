import type Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { keptMonitorIndex } from './monitor.js';

/** The part of the shell's `OsdWindowManager` Kompas calls. */
interface OsdWindowManager {
    showOne(monitorIndex: number, icon: Gio.Icon, label: string): void;
}

/** Shows the shell's OSD with an icon and a label on the monitor of the popup or hotkey (section 5.3). */
export function showOsd(icon: Gio.Icon, label: string): void {
    // TODO(#26): @girs/gnome-shell types Main.osdWindowManager as `any`. _initializeUI in
    // js/ui/main.js (tag 51.2) sets it to an OsdWindowManager before extensionManager.init().
    // NOTE: OsdWindowManager.showOne in js/ui/osdWindow.js (tag 51.2) hides the level bar when
    // no level is given.
    const osd = Main.osdWindowManager as OsdWindowManager;
    osd.showOne(keptMonitorIndex(), icon, label);
}
