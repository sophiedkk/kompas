import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { dbusCall, dbusErrorName } from './dbus.js';
import { error } from './lib/log.js';
import { type RequestKind, toRequestEntry } from './lib/prefs-request.js';
import { PREFS_REQUEST_KEY } from './lib/settings.js';
import { Waits } from './lib/wait.js';
import { glibWaitHost } from './wait-host.js';

// NOTE: the preferences host (js/dbusServices/extensions/extensionsService.js, GNOME Shell
// 51.2) gives its window this Wayland app id, its bus name, and no GTK application id.
const HOST = 'org.gnome.Shell.Extensions';
const HOST_PATH = '/org/gnome/Shell/Extensions';
const QUIT_LIMIT = { limitMs: 2000, pollMs: 100 };

// The two errors of a call that reached the service while it quit (section 10.2).
function isLost(thrown: unknown): boolean {
    return (
        thrown instanceof GLib.Error &&
        (thrown.matches(Gio.DBusError, Gio.DBusError.NO_REPLY) ||
            thrown.matches(Gio.DBusError, Gio.DBusError.UNKNOWN_METHOD))
    );
}

// NOTE: docs/architecture.md section 10.10: the call that opens the window carries no
// request, so the window reads what to open from this key.
export function writeRequest(
    settings: Gio.Settings,
    kind: RequestKind,
    { id, name }: { readonly id: string; readonly name: string },
): void {
    const entry = toRequestEntry({ kind, id, name, time: Date.now() });
    settings.set_value(PREFS_REQUEST_KEY, new GLib.Variant('(sssx)', entry));
}

/** Kompas's preferences window, as the shell reaches it (docs/architecture.md section 10.2). */
export class PreferencesWindow {
    readonly #uuid: string;
    readonly #title: string;
    readonly #waits = new Waits(glibWaitHost('preferences'), QUIT_LIMIT);
    readonly #cancellable = new Gio.Cancellable();
    #opening = false;

    /** `title` is the extension's own name, which the host gives the window. */
    constructor(uuid: string, title: string) {
        this.#uuid = uuid;
        this.#title = title;
    }

    // NOTE: OpenExtensionPrefs with an open window only fails ("Already showing a prefs dialog",
    // extensionsService.js, 51.2), and the window's own present() has no activation token.
    /** Brings the window to the front, or opens it (section 10.10). */
    show(): void {
        const window = global.display
            .list_all_windows()
            .find((w) => w.get_wm_class() === HOST && w.get_title() === this.#title);
        if (window !== undefined) {
            Main.activateWindow(window);
            return;
        }
        if (this.#opening) return;
        this.#opening = true;
        this.#open()
            .catch((thrown: unknown) => {
                if (this.#cancellable.is_cancelled()) return;
                error(`preferences: opening the window failed: ${dbusErrorName(thrown)}`);
            })
            .finally(() => {
                this.#opening = false;
            });
    }

    destroy(): void {
        this.#cancellable.cancel();
        this.#waits.cancelAll();
    }

    async #open(): Promise<void> {
        try {
            await this.#call();
        } catch (thrown: unknown) {
            if (!isLost(thrown)) throw thrown;
            await this.#serviceGone();
            if (!this.#cancellable.is_cancelled()) await this.#call();
        }
    }

    // NOTE: openExtensionPrefs in js/ui/extensionSystem.js (tag 51.2) makes this call, also
    // with the GDBus default time limit, because the service may have to start first.
    #call(): Promise<GLib.Variant> {
        return dbusCall({
            name: HOST,
            path: HOST_PATH,
            interfaceName: HOST,
            method: 'OpenExtensionPrefs',
            parameters: new GLib.Variant('(ssa{sv})', [this.#uuid, '', {}]),
            replyType: '()',
            cancellable: this.#cancellable,
            timeoutMs: -1,
        });
    }

    #serviceGone(): Promise<boolean> {
        let gone = false;
        return this.#waits.until(
            () => gone,
            (check) => {
                const watch = Gio.bus_watch_name(
                    Gio.BusType.SESSION,
                    HOST,
                    Gio.BusNameWatcherFlags.NONE,
                    null,
                    () => {
                        gone = true;
                        check();
                    },
                );
                return () => {
                    Gio.bus_unwatch_name(watch);
                };
            },
        );
    }
}
