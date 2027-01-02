// Checks for the Do Not Disturb and Night Light commands (docs/architecture.md section 10.17).
// They run in the throwaway session, and each one restores the keys it sets.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';

import { whileDisabled } from './caffeine-checks.js';
import {
    assert,
    childNamed,
    kompasLogLines,
    listed,
    rowFor,
    rowParts,
    say,
    searchFor,
    selectResult,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withOsd,
} from './helpers.js';

const DND_ID = 'command:do-not-disturb';
const NIGHT_ID = 'command:night-light';
const DND = { id: DND_ID, query: 'disturb', name: 'Do Not Disturb', schema: 'org.gnome.desktop.notifications', key: 'show-banners', onWhen: false, icon: 'notifications-disabled-symbolic' };
const NIGHT = { id: NIGHT_ID, query: 'night light', name: 'Night Light', schema: 'org.gnome.settings-daemon.plugins.color', key: 'night-light-enabled', onWhen: true, icon: 'night-light-symbolic' };
const SUPPORTED = 'night_light_supported';

// Sets `command`'s key so that it is off while `body` runs, then restores the old value.
async function whileOff(command, body) {
    const settings = new Gio.Settings({ schema_id: command.schema });
    const old = settings.get_boolean(command.key);
    settings.set_boolean(command.key, !command.onWhen);
    try {
        await body(settings);
    } finally {
        settings.set_boolean(command.key, old);
    }
}

// Shadows the monitor manager's read-only `night-light-supported` while `body` runs, so both
// answers can be tested on any machine. `answer.value` is what it says.
async function withNightLightSupport(value, body) {
    const manager = global.backend.get_monitor_manager();
    const answer = { value, changed: (next) => {
        answer.value = next;
        manager.notify('night-light-supported');
    } };
    Object.defineProperty(manager, SUPPORTED, { configurable: true, get: () => answer.value });
    try {
        await body(answer);
    } finally {
        delete manager[SUPPORTED];
    }
}

function badgeText(target, id) {
    return childNamed(rowFor(target, id), 'kompas-row-badge')?.text ?? null;
}

async function assertRow(target, command, badge, description) {
    await waitFor(`the ${command.name} row to show ${badge} and ${description}`, () => badgeText(target, command.id) === badge && rowParts(target, command.id).description === description);
}

async function pickWithEnter(command) {
    await withOpenPopup(async (target) => {
        await searchFor(target, command.query, command.id);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, command.id);
            tapKey(keyboard, Clutter.KEY_Return);
        });
        await waitFor('the popup to close after Enter', () => !target.isOpen);
    });
}

// Turns `command` on and off from its row, and checks the key, the OSD and the row.
async function switchesBothWays(command) {
    await whileOff(command, async (settings) => {
        await withOpenPopup(async (target) => {
            await searchFor(target, command.query, command.id);
            await assertRow(target, command, 'Off', 'Turn on');
            const name = childNamed(rowFor(target, command.id), 'kompas-row-name').text;
            assert(name === command.name, `the row is named ${name}`);
            const icons = childNamed(rowFor(target, command.id), 'kompas-row-icon').gicon.get_names();
            assert(icons.includes(command.icon), `the row icon is [${icons.join(', ')}]`);
        });
        await withOsd(`${command.name} on`, command.icon, () => pickWithEnter(command));
        assert(settings.get_boolean(command.key) === command.onWhen, `${command.key} is ${settings.get_boolean(command.key)} after Turn on`);
        await withOpenPopup(async (target) => {
            await searchFor(target, command.query, command.id);
            await assertRow(target, command, 'On', 'Turn off');
        });
        await withOsd(`${command.name} off`, command.icon, () => pickWithEnter(command));
        assert(settings.get_boolean(command.key) !== command.onWhen, `${command.key} is ${settings.get_boolean(command.key)} after Turn off`);
        await withOpenPopup(async (target) => {
            await searchFor(target, command.query, command.id);
            await assertRow(target, command, 'Off', 'Turn on');
            settings.set_boolean(command.key, command.onWhen);
            await assertRow(target, command, 'On', 'Turn off');
        });
    });
}

// Section 10.17: Enter writes `show-banners`, the OSD names the new state and the open row
// follows a change made elsewhere.
async function doNotDisturbSwitches() {
    await switchesBothWays(DND);
}

// Section 10.17: where the hardware can do it, Night Light switches `night-light-enabled`.
async function nightLightSwitches() {
    await withNightLightSupport(true, () => switchesBothWays(NIGHT));
}

// Section 10.17: Night Light is listed as `night-light-supported` says, in this shell and for
// both answers, and the open list follows the property.
async function nightLightSupport() {
    const real = global.backend.get_monitor_manager()[SUPPORTED];
    say(`NOTE this shell says night-light-supported is ${real}`);
    await withOpenPopup(async (target) => {
        target.setQuery(NIGHT.query);
        assert(target.resultIds.includes(NIGHT_ID) === real, `night-light-supported is ${real}, ${listed(target)}`);
    });
    await withNightLightSupport(false, async (answer) => {
        await withOpenPopup(async (target) => {
            target.setQuery(NIGHT.query);
            assert(!target.resultIds.includes(NIGHT_ID), `Night Light is listed without support, ${listed(target)}`);
            answer.changed(true);
            await waitFor('Night Light to enter the open list', () => target.resultIds.includes(NIGHT_ID));
            answer.changed(false);
            await waitFor('Night Light to leave the open list', () => !target.resultIds.includes(NIGHT_ID));
        });
    });
}

// Replaces `prototype[method]` while `body` runs.
async function withPatched(prototype, method, replacement, body) {
    const original = prototype[method];
    prototype[method] = replacement(original);
    try {
        await body();
    } finally {
        prototype[method] = original;
    }
}

async function assertUnlisted(why) {
    await withOpenPopup(async (target) => {
        for (const command of [DND, NIGHT]) {
            target.setQuery(command.query);
            assert(!target.resultIds.includes(command.id), `${command.name} is listed ${why}, ${listed(target)}`);
        }
        await searchFor(target, 'dark', 'command:dark-style');
    });
}

// Section 10.17: a locked key leaves the command out, and the other commands stay.
async function switchesLocked() {
    const keys = [DND.key, NIGHT.key];
    await withNightLightSupport(true, () =>
        withPatched(Gio.Settings.prototype, 'is_writable', (original) => function (key) {
            return !keys.includes(key) && original.call(this, key);
        }, () => assertUnlisted('while its key is locked')),
    );
}

// Section 10.17: a schema that is not installed leaves the command out, and Kompas starts.
async function switchesWithoutSchema() {
    const schemas = [DND.schema, NIGHT.schema];
    const logged = () => kompasLogLines(DND_ID.split(':')[1]) + kompasLogLines(NIGHT_ID.split(':')[1]);
    const errors = logged();
    await withNightLightSupport(true, () =>
        withPatched(Gio.SettingsSchemaSource.prototype, 'lookup', (original) => function (id, recursive) {
            return schemas.includes(id) ? null : original.call(this, id, recursive);
        }, async () => {
            // The modules ask for their schema when Kompas is enabled.
            await whileDisabled(async () => {});
            await assertUnlisted('without its schema');
        }),
    );
    await whileDisabled(async () => {});
    assert(logged() === errors, 'Kompas logged a failure of a switch without its schema');
}

export const switchChecks = [
    ['do-not-disturb-switches', doNotDisturbSwitches],
    ['night-light-switches', nightLightSwitches],
    ['night-light-support', nightLightSupport],
    ['switches-locked', switchesLocked],
    ['switches-without-schema', switchesWithoutSchema],
];
