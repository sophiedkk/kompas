// Quick links and the web addresses they open, for checks (docs/architecture.md section 13.2).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { assert, settings, withSetting } from './helpers.js';

const LINKS_KEY = 'quick-links';

export function linkId(address) {
    return `link:${GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, address, -1).slice(0, 16)}`;
}

export function withLinks(entries, body) {
    return withSetting(settings(), LINKS_KEY, new GLib.Variant('a(sss)', entries), body);
}

const HANDLER_ID = 'kompas-web-handler.desktop';

const OPENED_PATH = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-web-opened']);

// Never press Enter on the row unless this holds: another default would be a real browser.
export function assertInventedHandler() {
    for (const scheme of ['http', 'https']) {
        const id = Gio.AppInfo.get_default_for_uri_scheme(scheme)?.get_id();
        assert(id === HANDLER_ID, `the default ${scheme} handler is ${id}, not ${HANDLER_ID}`);
    }
}

export function opened() {
    if (!GLib.file_test(OPENED_PATH, GLib.FileTest.EXISTS)) return [];
    const [, bytes] = GLib.file_get_contents(OPENED_PATH);
    return new TextDecoder().decode(bytes).split('\n').filter((line) => line !== '');
}

export function forgetOpened() {
    if (GLib.file_test(OPENED_PATH, GLib.FileTest.EXISTS)) Gio.File.new_for_path(OPENED_PATH).delete(null);
}
