import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Screenshot from 'resource:///org/gnome/shell/ui/screenshot.js';

import type { CommandAction } from '../lib/actions.js';
import { splitKeywords } from '../lib/commands.js';
import { SignalTracker } from '../signal-tracker.js';
import type { CommandModule } from './command.js';

// NOTE: js/misc/systemActions.js (GNOME Shell tag 51.2) has this name, icon and keyword
// string. Reading them in the gnome-shell domain gives GNOME's own translations.
const DOMAIN = 'gnome-shell';
const ENGLISH_NAME = 'Take a Screenshot';
const ICON_NAME = 'record-screen-symbolic';
const ENGLISH_KEYWORDS = 'screenshot;screencast;snip;capture;record';

/** Take a Screenshot: opens GNOME Shell's screenshot view (docs/architecture.md section 10.18). */
export class TakeScreenshot implements CommandModule {
    readonly id = 'screenshot';
    readonly name = GLib.dpgettext2(DOMAIN, 'search-result', ENGLISH_NAME);
    readonly englishName = ENGLISH_NAME;
    readonly keywords = [
        ...splitKeywords(GLib.dgettext(DOMAIN, ENGLISH_KEYWORDS)),
        ...splitKeywords(ENGLISH_KEYWORDS),
    ];
    readonly icon = new Gio.ThemedIcon({ name: ICON_NAME });
    readonly texts = null;
    // Held while the overview hides.
    readonly #wait = new SignalTracker();

    // NOTE: docs/architecture.md section 10.18: the shell makes the view at startup, and GNOME
    // refuses it only on the login screen, where Kompas does not run.
    state(): 'none' | null {
        const view: unknown = Main.screenshotUI;
        const show: unknown = Screenshot.showScreenshotUI;
        return view && typeof show === 'function' ? 'none' : null;
    }

    // A popup that opens again would be in the picture, so the wait ends.
    open(): void {
        this.#wait.disconnectAll();
    }

    close(): void {
        // A wait starts after the popup closed, so it stays.
    }

    // NOTE: docs/architecture.md section 10.18: the popup is hidden by now and the view paints
    // the stage anew as it opens, so only the overview is waited for.
    run(action: CommandAction): void {
        if (action !== 'open') return;
        this.#wait.disconnectAll();
        if (!Main.overview.visible) {
            Screenshot.showScreenshotUI();
            return;
        }
        this.#wait.connectToEmitter(Main.overview, 'hidden', () => {
            this.#wait.disconnectAll();
            Screenshot.showScreenshotUI();
        });
    }

    destroy(): void {
        this.#wait.disconnectAll();
    }
}
