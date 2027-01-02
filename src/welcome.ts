import Clutter from 'gi://Clutter';
import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import { Deferred } from './deferred.js';
import { acceleratorLabel, type Keys } from './lib/key-label.js';
import { error } from './lib/log.js';
import { TOGGLE_KEY, WELCOME_SHOWN_KEY } from './lib/settings.js';
import { FirstRun, welcomeText } from './lib/welcome.js';
import { SignalTracker } from './signal-tracker.js';

const ICON_NAME = 'system-search-symbolic';

// NOTE: Clutter has a KEY_<name> constant for each keysym name (clutter-keysyms.h, Mutter
// 51.2); the shell has no Gdk to parse a name with.
const CONSTANTS: Readonly<Record<string, unknown>> = Clutter;

const KEYS: Keys = {
    keyval: (name) => {
        const value = CONSTANTS[`KEY_${name.replace(/^XF86/, '')}`];
        return typeof value === 'number' ? value : null;
    },
    unicode: (keyval) => Clutter.keysym_to_unicode(keyval),
};

// GTK's own translations, so the names match what Settings shows.
function gtkKeyName(msgid: string): string {
    return GLib.dpgettext2('gtk40', 'keyboard label', msgid);
}

/** What the first run reads and what the notification opens. */
export interface WelcomeParts {
    readonly settings: Gio.Settings;
    /** Whether Mutter took the binding of the toggle key. */
    readonly bound: boolean;
    /** Whether another shortcut uses the same keys (docs/architecture.md section 5.4). */
    readonly shared: () => boolean;
    readonly open: () => void;
    readonly preferences: () => void;
}

/**
 * Says once, after the first install, how to open Kompas (docs/architecture.md section 4.8).
 * `destroy()` takes the notification away and ends a pending decision or click.
 */
export class Welcome {
    readonly #parts: WelcomeParts;
    readonly #firstRun = new FirstRun();
    readonly #deferred = new Deferred();
    // The wait for the overview to hide after a click.
    readonly #leaving = new SignalTracker();
    #source: MessageTray.Source | null = null;

    constructor(parts: WelcomeParts, hadFile: Promise<boolean>) {
        this.#parts = parts;
        const { settings } = parts;
        const host = {
            shown: () => settings.get_boolean(WELCOME_SHOWN_KEY),
            changed: () =>
                settings.settings_schema
                    .list_keys()
                    .some((key) => settings.get_user_value(key) !== null),
            remember: () => settings.set_boolean(WELCOME_SHOWN_KEY, true),
            show: () => {
                this.#show();
            },
        };
        // decide() handles its own failures; this catch only keeps the promise handled.
        this.#firstRun.decide(hadFile, host, error).catch(() => {
            error('first run failed');
        });
    }

    destroy(): void {
        this.#firstRun.cancel();
        this.#leaving.disconnectAll();
        this.#deferred.cancel();
        this.#source?.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
    }

    #body(): string {
        const { settings, bound, shared } = this.#parts;
        const [accelerator] = bound ? settings.get_strv(TOGGLE_KEY) : [];
        const shortcut =
            accelerator === undefined ? null : acceleratorLabel(accelerator, KEYS, gtkKeyName);
        const texts = {
            open: _('Press %s to open it'),
            shared: _('Another shortcut also uses %s. Choose a different one in the settings'),
            choose: _('Choose a shortcut in the settings to open it'),
        };
        const text = texts[welcomeText(shortcut, shortcut !== null && shared())];
        return shortcut === null ? text : text.replace('%s', () => shortcut);
    }

    #show(): void {
        const source = new MessageTray.Source({ title: 'Kompas', iconName: ICON_NAME });
        // The source destroys itself once its notification goes.
        source.connectObject(
            'destroy',
            () => {
                this.#source = null;
            },
            this,
        );
        const notification = new MessageTray.Notification({
            source,
            title: _('Kompas Is Ready'),
            body: this.#body(),
            urgency: MessageTray.Urgency.NORMAL,
        });
        notification.connectObject(
            'activated',
            () => {
                this.#leaveThen('welcome: open', this.#parts.open);
            },
            this,
        );
        notification.addAction(_('Settings'), () => {
            this.#leaveThen('welcome: preferences', this.#parts.preferences);
        });
        Main.messageTray.add(source);
        this.#source = source;
        source.addNotification(notification);
    }

    // NOTE: docs/architecture.md section 4.8: _update in js/ui/overviewControls.js (tag 51.2)
    // grabs the key focus as the overview finishes hiding, which would close a popup opened
    // sooner, so `run` waits for `hidden`; the idle lets the click finish (section 4.4).
    #leaveThen(label: string, run: () => void): void {
        this.#leaving.disconnectAll();
        Main.panel.closeCalendar();
        if (!Main.overview.visible) {
            this.#deferred.run(label, run);
            return;
        }
        this.#leaving.connectToEmitter(Main.overview, 'hidden', () => {
            this.#leaving.disconnectAll();
            this.#deferred.run(label, run);
        });
        // The overview was asked back before it hid, so the click is dropped.
        this.#leaving.connectToEmitter(Main.overview, 'showing', () => {
            this.#leaving.disconnectAll();
        });
        Main.overview.hide();
    }
}
