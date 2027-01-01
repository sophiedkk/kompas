import Clutter from 'gi://Clutter';
import type St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { PopupEntry } from './entry.js';
import type { PopupSize } from './lib/size.js';
import { pressedOutside } from './popup-watch.js';
import type { SignalTracker } from './signal-tracker.js';

/** What the popup asks of the extension. */
export interface PopupHooks {
    /** The popup's size from its settings, read on each open (section 9.1). */
    readonly size: () => PopupSize;
    /** Opens the preferences window, on the list of keys when `keys` is true (section 5.6). */
    readonly preferences: (keys: boolean) => void;
}

/** The popup's actors that signal, for as long as the popup lives. */
export interface PopupActors {
    readonly root: St.Widget;
    readonly box: St.BoxLayout;
    readonly entry: PopupEntry;
    readonly list: St.BoxLayout;
}

/** What the popup does with each of them. */
export interface PopupEvents {
    readonly key: (keys: Clutter.KeyController) => boolean;
    readonly textChanged: () => void;
    readonly pressedOutside: () => void;
    readonly motion: (event: Clutter.Event) => void;
    readonly shellExits: () => void;
}

/**
 * Connects the signals of the popup's lifetime on `tracker` and puts its hidden root in the
 * shell's chrome.
 */
export function connectPopup(tracker: SignalTracker, actors: PopupActors, on: PopupEvents): void {
    const { root, box, entry, list } = actors;
    const keys = new Clutter.KeyController();
    // NOTE: js/ui/searchController.js (tag 51.2) captures keys on its entry so
    // ClutterText does not consume Up, Down and Enter first.
    entry.actor.add_action_full('kompas-keys', Clutter.EventPhase.CAPTURE, keys);
    tracker.connect(keys, 'key-press', () => on.key(keys));
    tracker.connect(entry.actor.clutter_text, 'text-changed', () => {
        entry.syncClearIcon();
        on.textChanged();
    });
    // NOTE: js/ui/searchController.js (tag 51.2) empties its entry on this signal; St.Entry
    // emits it for a click on the clear icon (st-entry.c), and text-changed searches again.
    tracker.connect(entry.actor, 'secondary-icon-clicked', () => {
        entry.actor.set_text('');
    });
    tracker.connect(root, 'button-press-event', (_actor, event) => {
        if (!pressedOutside(event, box)) return Clutter.EVENT_PROPAGATE;
        on.pressedOutside();
        return Clutter.EVENT_STOP;
    });
    tracker.connect(list, 'motion-event', (_actor, event) => {
        on.motion(event);
        return Clutter.EVENT_PROPAGATE;
    });
    // NOTE: docs/architecture.md section 5.1: the closed popup stays in the chrome, hidden,
    // so the stage owns it until destroy(); off the stage, GJS's last sweep would destroy
    // the entry and run ShellEntry's destroy handler (js/ui/shellEntry.js, tag 51.2).
    Main.layoutManager.addTopChrome(root);
    // NOTE: docs/architecture.md section 5.1: the shell destroys uiGroup when it exits, and
    // a destroy handler runs before Clutter destroys the children (clutter-actor.c, Mutter
    // 51.2), so the entry's menu is destroyed while the BoxPointer it reaches still exists.
    tracker.connect(Main.layoutManager.uiGroup, 'destroy', () => {
        on.shellExits();
    });
}
