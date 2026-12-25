import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import type Gtk from 'gi://Gtk';

import {
    NO_REQUEST,
    parseRequestEntry,
    type PrefsRequest,
    readRequest,
    type RequestKind,
} from './lib/prefs-request.js';
import { PREFS_REQUEST_KEY } from './lib/settings.js';

/** What opens for each kind of request. */
export type RequestHandlers = Readonly<Record<RequestKind, (request: PrefsRequest) => void>>;

/**
 * Handles `prefs-request` now and whenever it changes (docs/architecture.md section 10.10):
 * empties the key, presents the window and opens what was asked. The handler on `settings`
 * is added to `handlers`, which the window disconnects when it closes.
 */
export function handleRequests(
    window: Gtk.Window,
    settings: Gio.Settings,
    handlers: number[],
    open: RequestHandlers,
): void {
    const handle = (): void => {
        const value: unknown = settings.get_value(PREFS_REQUEST_KEY).deepUnpack();
        const entry = parseRequestEntry(value);
        // The empty value, which emptying the key below also reports.
        if (entry[0] === '') return;
        settings.set_value(PREFS_REQUEST_KEY, new GLib.Variant('(sssx)', NO_REQUEST));
        const request = readRequest(entry, Date.now());
        if (request === null) return;
        window.present();
        open[request.kind](request);
    };
    handlers.push(settings.connect(`changed::${PREFS_REQUEST_KEY}`, handle));
    handle();
}
