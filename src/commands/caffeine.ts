import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { dbusCall, dbusErrorName } from '../dbus.js';
import type { CommandAction, CommandState } from '../lib/actions.js';
import { splitKeywords } from '../lib/commands.js';
import { Inhibitor, type InhibitCalls } from '../lib/inhibitor.js';
import { warn } from '../lib/log.js';
import type { SwitchTexts } from '../lib/switch-report.js';
import type { CommandModule } from './command.js';

const BUS_NAME = 'org.gnome.SessionManager';
const OBJECT_PATH = '/org/gnome/SessionManager';
// NOTE: org.gnome.SessionManager.xml (gnome-session tag 51.0): Inhibit takes
// (app_id, ignored, reason, flags) and flag 8 keeps the session from being marked idle.
const IDLE_FLAG = 8;

const ENGLISH_NAME = 'Caffeine';
const ICON_NAME = 'preferences-desktop-screensaver-symbolic';
const ENGLISH_KEYWORDS = 'keep awake;screen;sleep;idle;';

function call(method: string, parameters: GLib.Variant, replyType: string, timeoutMs?: number) {
    return dbusCall({
        name: BUS_NAME,
        path: OBJECT_PATH,
        interfaceName: BUS_NAME,
        method,
        parameters,
        replyType,
        flags: Gio.DBusCallFlags.NO_AUTO_START,
        // NOTE: docs/architecture.md section 10.5: a cancelled call drops the reply, and with
        // Inhibit the cookie, while the inhibitor stays.
        cancellable: null,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).catch((error: unknown) => {
        const named = new Error('D-Bus call failed');
        named.name = dbusErrorName(error);
        throw named;
    });
}

function sessionCalls(appId: string): InhibitCalls {
    return {
        async inhibit() {
            // NOTE: gsm_manager_inhibit in gnome-session/gsm-manager.c (tag 51.0) refuses an
            // empty reason, and `gnome-session-inhibit --list` shows it to a person.
            const parameters = new GLib.Variant('(susu)', [
                appId,
                0,
                _('Caffeine is turned on'),
                IDLE_FLAG,
            ]);
            // A timeout would drop the reply as cancelling does, so this call has none.
            const reply = await call('Inhibit', parameters, '(u)', GLib.MAXINT32);
            // The reply type of the call makes this a `(u)`.
            const [cookie] = reply.deepUnpack() as [number];
            return cookie;
        },
        async uninhibit(cookie) {
            await call('Uninhibit', new GLib.Variant('(u)', [cookie]), '()');
        },
    };
}

/**
 * Caffeine: an idle inhibitor of the session manager (docs/architecture.md sections 10.2 and
 * 10.5). It is listed while the session manager runs and on while Kompas holds a cookie.
 */
export class Caffeine implements CommandModule {
    readonly id = 'caffeine';
    readonly name = _('Caffeine');
    readonly englishName = ENGLISH_NAME;
    readonly keywords = [
        ...splitKeywords(_('keep awake;screen;sleep;idle;')),
        ...splitKeywords(ENGLISH_KEYWORDS),
    ];
    readonly icon = new Gio.ThemedIcon({ name: ICON_NAME });
    readonly texts: SwitchTexts = {
        turnedOn: _('Caffeine on'),
        turnedOff: _('Caffeine off'),
        couldNotTurnOn: _('Could not turn on Caffeine'),
        couldNotTurnOff: _('Could not turn off Caffeine'),
    };
    readonly #inhibitor: Inhibitor;
    readonly #watch: number;
    #present = false;
    #changed: (() => void) | null = null;

    constructor(appId: string) {
        this.#inhibitor = new Inhibitor(
            sessionCalls(appId),
            () => {
                this.#changed?.();
            },
            (message) => {
                warn(`caffeine: ${message}`);
            },
        );
        // NOTE: g_bus_watch_name without AUTO_START starts no service
        // (https://docs.gtk.org/gio/func.bus_watch_name.html). A new owner is reported as a
        // vanished name first, so a cookie of the old one is dropped.
        this.#watch = Gio.bus_watch_name(
            Gio.BusType.SESSION,
            BUS_NAME,
            Gio.BusNameWatcherFlags.NONE,
            () => {
                this.#present = true;
                this.#changed?.();
            },
            () => {
                this.#present = false;
                this.#inhibitor.lost();
                this.#changed?.();
            },
        );
    }

    state(): CommandState | null {
        if (!this.#present) return null;
        return this.#inhibitor.held ? 'on' : 'off';
    }

    open(changed: () => void): void {
        this.#changed = changed;
    }

    close(): void {
        this.#changed = null;
    }

    run(action: CommandAction): void {
        // A command with a state offers no other action, and nothing blocks an inhibitor.
        if (action !== 'turn-on' && action !== 'turn-off') return;
        this.#inhibitor.set(action === 'turn-on');
    }

    destroy(): void {
        this.#changed = null;
        Gio.bus_unwatch_name(this.#watch);
        this.#inhibitor.destroy();
    }
}
