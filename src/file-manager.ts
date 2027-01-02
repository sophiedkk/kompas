import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { dbusCall } from './dbus.js';

// NOTE: docs/architecture.md section 7.1: ShowItems(uris, startup id) of
// org.freedesktop.FileManager1 opens each URI's folder with the item selected
// (data/freedesktop-dbus-interfaces.xml, Nautilus tag 51.2).
export function showItems(uri: string, cancellable: Gio.Cancellable): Promise<GLib.Variant> {
    return dbusCall({
        name: 'org.freedesktop.FileManager1',
        path: '/org/freedesktop/FileManager1',
        interfaceName: 'org.freedesktop.FileManager1',
        method: 'ShowItems',
        parameters: new GLib.Variant('(ass)', [[uri], '']),
        replyType: '()',
        cancellable,
    });
}
