import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { error } from './lib/log.js';

// The domain and code only: a message can hold the address, and with it what was typed.
function domainAndCode(thrown: unknown): string {
    if (thrown instanceof GLib.Error)
        return `${GLib.quark_to_string(thrown.domain)} ${String(thrown.code)}`;
    return 'unknown error';
}

/**
 * Opens `address` with the app for its scheme. A failure is logged under `label`, and nothing
 * is logged once `cancellable` is cancelled. `failed` runs after the log line.
 */
export function openAddress(
    address: string,
    cancellable: Gio.Cancellable,
    label: string,
    failed?: () => void,
): void {
    // NOTE: docs/architecture.md section 10.3: the context is the one network.js makes
    // (js/ui/status/network.js, tag 51.2), so the browser gets a startup notification.
    const context = global.create_app_launch_context(global.get_current_time(), -1);
    Gio.AppInfo.launch_default_for_uri_async(address, context, cancellable, (_app, result) => {
        try {
            Gio.AppInfo.launch_default_for_uri_finish(result);
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled()) return;
            error(`${label}: cannot open the address (${domainAndCode(thrown)})`);
            failed?.();
        }
    });
}
