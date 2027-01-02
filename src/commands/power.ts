import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { dbusCall, dbusErrorName } from '../dbus.js';
import type { CommandAction } from '../lib/actions.js';
import { splitKeywords } from '../lib/commands.js';
import { warn } from '../lib/log.js';
import { asksFirst, canIsListed, type PowerId, powerNote } from '../lib/power.js';
import { SignalTracker } from '../signal-tracker.js';
import type { CommandModule } from './command.js';
import { releaseSettings } from '../release-settings.js';

const SESSION_NAME = 'org.gnome.SessionManager';
const SESSION_PATH = '/org/gnome/SessionManager';
const SCREEN_SAVER_NAME = 'org.gnome.ScreenSaver';
const SCREEN_SHIELD_NAME = 'org.gnome.Shell.ScreenShield';
const LOCKDOWN_SCHEMA = 'org.gnome.desktop.lockdown';
const PROMPT_KEY = 'logout-prompt';

interface PowerCall {
    readonly name: string;
    readonly path: string;
    readonly method: string;
    readonly parameters: GLib.Variant | null;
    readonly flags: Gio.DBusCallFlags;
}

/** When a command is listed: the answer of a `Can` call, or a lockdown key that is off. */
type Gate =
    | { readonly kind: 'can'; readonly method: string }
    | { readonly kind: 'lockdown'; readonly key: string; readonly owner: string | null };

interface PowerSpec {
    readonly id: PowerId;
    readonly name: string;
    readonly englishName: string;
    readonly keywords: readonly string[];
    readonly icon: string;
    readonly call: PowerCall;
    readonly gate: Gate;
}

function sessionCall(method: string, parameters: GLib.Variant | null = null): PowerCall {
    const flags = Gio.DBusCallFlags.NO_AUTO_START;
    return { name: SESSION_NAME, path: SESSION_PATH, method, parameters, flags };
}

function keywords(translated: string, english: string): string[] {
    return [...splitKeywords(translated), ...splitKeywords(english)];
}

// NOTE: js/misc/systemActions.js (GNOME Shell tag 51.2) has these names, keywords and icons,
// and Logout(0) asks for the normal dialog. Suspend's moon: docs/architecture.md section 10.8.
// A function, because gettext works only once the extension is enabled.
function powerSpecs(): readonly PowerSpec[] {
    return [
        {
            id: 'lock-screen',
            name: _('Lock Screen'),
            englishName: 'Lock Screen',
            keywords: keywords(_('lock screen'), 'lock screen'),
            icon: 'system-lock-screen-symbolic',
            // NOTE: org.gnome.ScreenSaver is a D-Bus activated service that passes Lock on to
            // the shell (js/dbusServices/screensaver/screenSaverService.js, tag 51.2), so the
            // call may start it.
            call: {
                name: SCREEN_SAVER_NAME,
                path: '/org/gnome/ScreenSaver',
                method: 'Lock',
                parameters: null,
                flags: Gio.DBusCallFlags.NONE,
            },
            gate: { kind: 'lockdown', key: 'disable-lock-screen', owner: SCREEN_SHIELD_NAME },
        },
        {
            id: 'suspend',
            name: _('Suspend'),
            englishName: 'Suspend',
            keywords: keywords(_('suspend;sleep'), 'suspend;sleep'),
            icon: 'weather-clear-night-symbolic',
            call: sessionCall('Suspend'),
            gate: { kind: 'can', method: 'CanSuspend' },
        },
        {
            id: 'log-out',
            name: _('Log Out'),
            englishName: 'Log Out',
            keywords: keywords(_('logout;log out;sign off'), 'logout;log out;sign off'),
            icon: 'system-log-out-symbolic',
            call: sessionCall('Logout', new GLib.Variant('(u)', [0])),
            gate: { kind: 'lockdown', key: 'disable-log-out', owner: null },
        },
        {
            id: 'restart',
            name: _('Restart'),
            englishName: 'Restart',
            keywords: keywords(_('reboot;restart;'), 'reboot;restart;'),
            icon: 'system-reboot-symbolic',
            call: sessionCall('Reboot'),
            gate: { kind: 'can', method: 'CanReboot' },
        },
        {
            id: 'power-off',
            name: _('Power Off'),
            englishName: 'Power Off',
            keywords: keywords(
                _('power off;poweroff;shutdown;halt;stop'),
                'power off;poweroff;shutdown;halt;stop',
            ),
            icon: 'system-shutdown-symbolic',
            call: sessionCall('Shutdown'),
            gate: { kind: 'can', method: 'CanShutdown' },
        },
    ];
}

// Null when the schema or its key is missing, such as on a system without gnome-session.
function promptSettings(): Gio.Settings | null {
    const schema = Gio.SettingsSchemaSource.get_default()?.lookup(SESSION_NAME, true) ?? null;
    if (schema?.has_key(PROMPT_KEY) !== true) return null;
    return new Gio.Settings({ settings_schema: schema });
}

/**
 * One power command (docs/architecture.md section 10.8): a method of the session manager or
 * the screen saver. It has no state, and its action is never recorded.
 */
class PowerCommand implements CommandModule {
    readonly id: PowerId;
    readonly name: string;
    readonly englishName: string;
    readonly keywords: readonly string[];
    readonly icon: Gio.Icon;
    readonly texts = null;
    readonly ownAction = 'run-power';
    readonly #call: PowerCall;
    readonly #gate: Gate;
    readonly #prompt = promptSettings();
    readonly #lockdown = new Gio.Settings({ schema_id: LOCKDOWN_SCHEMA });
    readonly #tracker = new SignalTracker();
    // Cancelled by destroy() only, so a reply after close() still updates the answer.
    readonly #cancellable = new Gio.Cancellable();
    readonly #watch: number | null = null;
    #owned = false;
    // The last answer of the `Can` call, or null before the first one and after a failed one.
    #availability: number | null = null;
    #changed: (() => void) | null = null;

    constructor(spec: PowerSpec) {
        this.id = spec.id;
        this.name = spec.name;
        this.englishName = spec.englishName;
        this.keywords = spec.keywords;
        this.icon = new Gio.ThemedIcon({ name: spec.icon });
        this.#call = spec.call;
        this.#gate = spec.gate;
        // A result resolves before the popup ever opened (docs/architecture.md section 10.10).
        if (spec.gate.kind === 'can') this.#refresh(spec.gate.method);
        if (spec.gate.kind === 'lockdown' && spec.gate.owner !== null) {
            this.#watch = Gio.bus_watch_name(
                Gio.BusType.SESSION,
                spec.gate.owner,
                Gio.BusNameWatcherFlags.NONE,
                () => {
                    this.#setOwned(true);
                },
                () => {
                    this.#setOwned(false);
                },
            );
        }
    }

    state(): 'none' | null {
        const gate = this.#gate;
        const listed =
            gate.kind === 'can'
                ? canIsListed(this.#availability)
                : !this.#lockdown.get_boolean(gate.key) && (gate.owner === null || this.#owned);
        return listed ? 'none' : null;
    }

    note(): string {
        const prompt = this.#prompt;
        const readPrompt = prompt && ((): boolean => prompt.get_boolean(PROMPT_KEY));
        switch (powerNote(this.id, asksFirst(readPrompt))) {
            case 'locks-right-away':
                return _('Locks right away');
            case 'suspends-without-asking':
                return _('Suspends without asking');
            case 'asks-first':
                return _('Asks first');
            case 'without-asking':
                return _('Without asking');
        }
    }

    open(changed: () => void): void {
        this.#changed = changed;
        const gate = this.#gate;
        if (gate.kind === 'lockdown') {
            this.#tracker.connect(this.#lockdown, `changed::${gate.key}`, changed);
            return;
        }
        // A polkit rule can change without a signal, so each opening asks again.
        this.#refresh(gate.method);
    }

    close(): void {
        this.#changed = null;
        this.#tracker.disconnectAll();
    }

    run(action: CommandAction): void {
        if (action !== 'run-power') return;
        this.#send().catch((error: unknown) => {
            warn(`power: ${this.id} failed: ${dbusErrorName(error)}`);
        });
    }

    destroy(): void {
        this.close();
        this.#cancellable.cancel();
        if (this.#watch !== null) Gio.bus_unwatch_name(this.#watch);
        releaseSettings(this.#prompt, this.#lockdown);
    }

    #setOwned(owned: boolean): void {
        this.#owned = owned;
        this.#changed?.();
    }

    #refresh(method: string): void {
        this.#ask(method).catch((error: unknown) => {
            warn(`power: ${method} reply failed: ${dbusErrorName(error)}`);
        });
    }

    async #ask(method: string): Promise<void> {
        let availability: number | null = null;
        try {
            const reply = await dbusCall({
                name: SESSION_NAME,
                path: SESSION_PATH,
                interfaceName: SESSION_NAME,
                method,
                parameters: null,
                replyType: '(u)',
                flags: Gio.DBusCallFlags.NO_AUTO_START,
                cancellable: this.#cancellable,
            });
            // The reply type of the call makes this a `(u)`.
            [availability] = reply.deepUnpack() as [number];
        } catch (error: unknown) {
            if (this.#cancellable.is_cancelled()) return;
            warn(`power: ${method} failed: ${dbusErrorName(error)}`);
        }
        this.#availability = availability;
        this.#changed?.();
    }

    async #send(): Promise<void> {
        const { name, path, method, parameters, flags } = this.#call;
        try {
            await dbusCall({
                name,
                path,
                interfaceName: name,
                method,
                parameters,
                replyType: '()',
                flags,
                cancellable: this.#cancellable,
                // Reboot and Shutdown reply once their dialog closed, and Lock once locked.
                timeoutMs: GLib.MAXINT32,
            });
        } catch (error: unknown) {
            // NOTE: cancel_end_session in gnome-session/gsm-manager.c (tag 51.0) ends the call
            // of a cancelled dialog with G_IO_ERROR_CANCELLED, which GDBus decodes to the same
            // error a call that disable() cancels has.
            if (
                error instanceof GLib.Error &&
                error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)
            )
                return;
            throw error;
        }
    }
}

/** Lock Screen, Suspend, Log Out, Restart and Power Off. */
export function powerCommands(): CommandModule[] {
    return powerSpecs().map((spec) => new PowerCommand(spec));
}
