import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { PopupEntry } from './entry.js';
import { chooseMonitor } from './monitor.js';
import type { PopupLayout } from './popup-layout.js';
import type { RowList } from './row-list.js';
import type { SignalTracker } from './signal-tracker.js';

/** What the open popup follows outside itself (docs/architecture.md section 5.5). */
export interface OpenPopup {
    readonly root: St.Widget;
    readonly entry: PopupEntry;
    readonly layout: PopupLayout;
    readonly view: Pick<RowList, 'keepSelectionInView'>;
    readonly close: () => void;
}

function onKeyFocusChanged({ root, entry, close }: OpenPopup): void {
    const focus = global.stage.key_focus;
    if (entry.menuHolds(focus)) return;
    if (focus !== null && root.contains(focus)) return;
    // NOTE: docs/architecture.md section 5.5: _update in js/ui/overviewControls.js (tag 51.2)
    // grabs the focus as the overview's animation ends. The nested notify sees the entry.
    if (focus !== null && Main.layoutManager.overviewGroup.contains(focus)) entry.takeFocus();
    else close();
}

function onMonitorsChanged({ layout, view, close }: OpenPopup): void {
    // The monitors' numbers can change, so the rule chooses again (section 5.3).
    if (!chooseMonitor()) close();
    else {
        layout.resize();
        layout.place();
        view.keepSelectionInView();
    }
}

/** Connects on `tracker`, the open popup's, which closing disconnects. */
export function watchOpenPopup(tracker: SignalTracker, popup: OpenPopup): void {
    tracker.connect(global.stage, 'notify::key-focus', () => {
        onKeyFocusChanged(popup);
    });
    tracker.connect(Main.layoutManager, 'monitors-changed', () => {
        onMonitorsChanged(popup);
    });
    // NOTE: js/ui/main.js (tag 51.2) reloads the theme on notify::high-contrast, so the
    // open popup follows a change too; extension stylesheets have no high-contrast variant
    // (_loadExtensionStylesheet in js/ui/extensionSystem.js), so the class marks it.
    tracker.connect(St.Settings.get(), 'notify::high-contrast', () => {
        popup.layout.applyStyle();
    });
    // NOTE: getStyleVariant in js/ui/main.js (tag 51.2) follows this setting, and an extension
    // has one stylesheet at a time, so a class marks the light style.
    tracker.connect(St.Settings.get(), 'notify::color-scheme', () => {
        popup.layout.applyStyle();
    });
}

/** True when a press lies outside `box`, so it closes the popup. */
export function pressedOutside(event: Clutter.Event, box: Clutter.Actor): boolean {
    const [x, y] = event.get_coords();
    return !box.get_transformed_extents().contains_point(new Graphene.Point({ x, y }));
}
