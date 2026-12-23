import GLib from 'gi://GLib';

import type { AddressParts } from './lib/web-search.js';

/** `AddressParts` through GLib, for the shell and the preferences process. */
export const addressParts: AddressParts = {
    // NOTE: docs/architecture.md section 10.3: no reserved characters are allowed through and no
    // UTF-8 is kept (https://docs.gtk.org/glib/type_func.Uri.escape_string.html).
    escape: (text) => GLib.Uri.escape_string(text, null, false),
    scheme(address) {
        try {
            return GLib.Uri.parse(address, GLib.UriFlags.NONE).get_scheme();
        } catch {
            // GLib.Uri.parse throws for text that is not a URI, which is an invalid setting.
            return null;
        }
    },
};
