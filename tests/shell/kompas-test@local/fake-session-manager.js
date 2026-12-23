// A fake org.gnome.SessionManager with the two calls of an inhibitor, as
// org.gnome.SessionManager.xml (gnome-session tag 51.0) declares them (docs/architecture.md
// section 10.5). The headless shell runs without a session manager and does not own the name.

import GLib from 'gi://GLib';

import { startFakeService } from './fake-service.js';

export const SESSION_MANAGER_NAME = 'org.gnome.SessionManager';
export const INHIBIT_ERROR = 'local.kompas.Error.Inhibit';
export const INHIBIT_ERROR_DETAIL = 'invented secret detail';

const XML = `<node><interface name="org.gnome.SessionManager">
<method name="Inhibit"><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="s" direction="in"/><arg type="u" direction="in"/><arg type="u" direction="out"/></method>
<method name="Uninhibit"><arg type="u" direction="in"/></method>
</interface></node>`;

// The fake records each call. `fail` makes Inhibit answer with an error, and `hold` keeps its
// replies until release().
export async function startSessionManager({ fail = false, hold = false } = {}) {
    const fake = { inhibits: [], uninhibits: [], pending: [] };
    let cookie = 4100;
    const answer = (invocation, value) => invocation.return_value(new GLib.Variant('(u)', [value]));
    const impl = {
        InhibitAsync([appId, , reason, flags], invocation) {
            const value = ++cookie;
            fake.inhibits.push({ appId, reason, flags, cookie: value });
            if (fail) invocation.return_dbus_error(INHIBIT_ERROR, INHIBIT_ERROR_DETAIL);
            else if (hold) fake.pending.push({ invocation, value });
            else answer(invocation, value);
        },
        UninhibitAsync([value], invocation) {
            fake.uninhibits.push(value);
            invocation.return_value(null);
        },
    };
    fake.release = () => {
        for (const { invocation, value } of fake.pending.splice(0)) answer(invocation, value);
    };
    const service = await startFakeService({ name: SESSION_MANAGER_NAME, path: '/org/gnome/SessionManager', xml: XML, impl });
    fake.stop = service.stop;
    return fake;
}
