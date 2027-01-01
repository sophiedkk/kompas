// Checks for the power commands (docs/architecture.md section 10.8), against the invented
// services of fake-power.js. Every action goes through runPower(), which first verifies that
// each name belongs to an invented service.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { whileDisabled } from './caffeine-checks.js';
import { REFUSED_DETAIL, REFUSED_ERROR, SCREEN_SHIELD, hasOwner, startPowerFakes } from './fake-power.js';
import {
    HISTORY_PATH,
    assert,
    childNamed,
    findActors,
    kompasLogLines,
    listed,
    rowFor,
    rowParts,
    searchFor,
    selectResult,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withSetting,
    withoutOsd,
} from './helpers.js';

export const COMMANDS = [
    { id: 'command:lock-screen', query: 'lock screen', name: 'Lock Screen', method: 'Lock', args: [], icon: 'system-lock-screen-symbolic', line: 'Locks right away' },
    { id: 'command:suspend', query: 'suspend', name: 'Suspend', method: 'Suspend', args: [], icon: 'weather-clear-night-symbolic', line: 'Suspends without asking' },
    { id: 'command:log-out', query: 'log out', name: 'Log Out', method: 'Logout', args: [0], icon: 'system-log-out-symbolic', line: 'Asks first' },
    { id: 'command:restart', query: 'restart', name: 'Restart', method: 'Reboot', args: [], icon: 'system-reboot-symbolic', line: 'Asks first' },
    { id: 'command:power-off', query: 'power off', name: 'Power Off', method: 'Shutdown', args: [], icon: 'system-shutdown-symbolic', line: 'Asks first' },
];
const [LOCK, SUSPEND, LOG_OUT, RESTART, POWER_OFF] = COMMANDS;

const lockdown = () => new Gio.Settings({ schema_id: 'org.gnome.desktop.lockdown' });

function failures(command) {
    return kompasLogLines(`power: ${command.id.slice('command:'.length)} failed: ${REFUSED_ERROR}`);
}

async function waitListed(target, command) {
    await searchFor(target, command.query, command.id);
}

// Opens the popup on the command's query and waits until the list has it, or has it not.
async function assertListed(command, expected) {
    await withOpenPopup(async (target) => {
        target.setQuery(command.query);
        await waitFor(`${command.id} to be ${expected ? 'listed' : 'gone'}`, () => target.resultIds.includes(command.id) === expected);
    });
}

// Runs `body` with the invented services, then stops them and waits until Kompas saw it.
export async function withPower(options, body) {
    const fake = await startPowerFakes(options);
    try {
        await body(fake);
    } finally {
        await fake.stop();
        await assertListed(RESTART, false);
        await assertListed(LOCK, false);
    }
}

// The one way these checks run a power action: verify the owners, then press Enter on the row.
export async function runPower(fake, command) {
    await withOpenPopup(async (target) => {
        await waitListed(target, command);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, command.id);
            fake.verify();
            tapKey(keyboard, Clutter.KEY_Return);
        });
        await waitFor('the popup to close after Enter', () => !target.isOpen);
    });
}

const called = (fake, command) => fake.power.calls.filter(([method]) => method === command.method);

async function runAndWait(fake, command) {
    const before = called(fake, command).length;
    await runPower(fake, command);
    await waitFor(`the ${command.method} call`, () => called(fake, command).length === before + 1);
}

// Section 10.8: with no session manager and no screen shield, only Log Out is listed.
async function powerUnlisted() {
    assert(!hasOwner(SCREEN_SHIELD), 'the headless shell owns the screen shield name');
    await assertListed(LOG_OUT, true);
    for (const command of [LOCK, SUSPEND, RESTART, POWER_OFF]) await assertListed(command, false);
}

// Section 10.8: each row has its icon and second line, and Enter sends its call with its
// arguments, once, after the popup closed and released its grab.
async function powerCalls() {
    await withPower({}, async (fake) => {
        const bus = Gio.DBus.session;
        const call = bus.call;
        const grabs = [];
        // The arguments of g_dbus_connection_call: the method is the fourth.
        bus.call = function (...args) {
            if (COMMANDS.some(({ method }) => method === args[3])) grabs.push([args[3], Main.modalActorFocusStack.length, findActors('kompas-box').some((box) => box.is_mapped())]);
            return call.apply(this, args);
        };
        try {
            for (const command of COMMANDS) {
                await withOpenPopup(async (target) => {
                    await waitListed(target, command);
                    const { description } = rowParts(target, command.id);
                    assert(description === command.line, `${command.id} says "${description}"`);
                    const icon = childNamed(rowFor(target, command.id), 'kompas-row-icon').gicon.get_names();
                    assert(icon.includes(command.icon), `${command.id} has the icons [${icon.join(', ')}]`);
                    assert(childNamed(rowFor(target, command.id), 'kompas-row-badge') === null, `${command.id} has a badge`);
                });
                await withoutOsd(() => runAndWait(fake, command));
                const [sent] = called(fake, command);
                assert(sent.slice(1).join() === command.args.join(), `${command.method} got [${sent.slice(1).join(', ')}]`);
            }
        } finally {
            delete bus.call;
        }
        assert(grabs.length === COMMANDS.length, `${grabs.length} calls seen`);
        for (const [method, modals, mapped] of grabs) assert(modals === 0 && !mapped, `${method} left with ${modals} grabs and the popup ${mapped ? 'shown' : 'hidden'}`);
        assert(fake.power.calls.length === COMMANDS.length, `calls: ${fake.power.calls.map(([method]) => method).join(', ')}`);
    });
}

// Section 10.8: the action list offers the action named after the command, then Set Alias, Set Hotkey and Show
// Preview, and Enter runs the command.
async function powerActionList() {
    await withPower({}, async (fake) => {
        await withOpenPopup(async (target) => {
            await waitListed(target, SUSPEND);
            await withKeyboard(async (keyboard) => {
                await selectResult(keyboard, target, SUSPEND.id);
                tapKey(keyboard, Clutter.KEY_Tab);
                const labels = () => findActors('kompas-action-label').map((label) => label.text);
                await waitFor('the action list', () => labels().length > 0);
                assert(labels().join() === `${SUSPEND.name},Set Alias…,Set Hotkey…,Show Preview`, `the action list shows [${labels().join(', ')}]`);
                fake.verify();
                tapKey(keyboard, Clutter.KEY_Return);
            });
            await waitFor('the popup to close', () => !target.isOpen);
        });
        await waitFor('the Suspend call', () => called(fake, SUSPEND).length === 1);
    });
}

// Section 10.8: each Can call runs on every opening, 0 and a failed call unlist, and the
// failure is logged by its error name only.
async function powerCanAnswers() {
    await withPower({}, async (fake) => {
        for (const [command, method] of [[SUSPEND, 'CanSuspend'], [RESTART, 'CanReboot'], [POWER_OFF, 'CanShutdown']]) {
            await assertListed(command, true);
            fake.power.can[method] = 0;
            await assertListed(command, false);
            fake.power.can[method] = 2;
            await assertListed(command, true);
            const line = `power: ${method} failed: ${REFUSED_ERROR}`;
            const before = kompasLogLines(line);
            fake.power.can[method] = 'fail';
            await assertListed(command, false);
            await waitFor('the failed Can call to be logged', () => kompasLogLines(line) > before);
        }
        assert(kompasLogLines(REFUSED_DETAIL) === 0, 'the log holds the error message');
    });
}

// Section 10.8: a reply that arrives while the popup is open lists the command, and until the
// first one it is not listed.
async function powerLateReply() {
    await withPower({ behaviour: { CanReboot: 'hold' } }, async (fake) => {
        await whileDisabled(() => Promise.resolve());
        await withOpenPopup(async (target) => {
            target.setQuery(RESTART.query);
            await waitFor('the fake to hold CanReboot', () => fake.power.pending.length === 1);
            assert(!target.resultIds.includes(RESTART.id), `Restart is listed before a reply, ${listed(target)}`);
            fake.release();
            await waitFor('Restart to enter the open list', () => target.resultIds.includes(RESTART.id));
        });
    });
}

// Section 10.8: the two lockdown keys unlist Lock Screen and Log Out, also in an open popup.
async function powerLockdown() {
    await withPower({}, async () => {
        for (const [command, key] of [[LOCK, 'disable-lock-screen'], [LOG_OUT, 'disable-log-out']]) {
            await withOpenPopup(async (target) => {
                await waitListed(target, command);
                await withSetting(lockdown(), key, new GLib.Variant('b', true), () =>
                    waitFor(`${command.id} to leave the open list`, () => !target.resultIds.includes(command.id)),
                );
                await waitListed(target, command);
            });
            await withSetting(lockdown(), key, new GLib.Variant('b', true), () => assertListed(command, false));
        }
    });
}

// Section 10.8: Lock Screen is listed while org.gnome.Shell.ScreenShield has an owner.
async function powerScreenShield() {
    await withPower({ shield: false }, async (fake) => {
        await assertListed(LOCK, false);
        await withOpenPopup(async (target) => {
            target.setQuery(LOCK.query);
            await fake.startShield();
            await waitFor('Lock Screen to enter the open list', () => target.resultIds.includes(LOCK.id));
            fake.stopShield();
            await waitFor('Lock Screen to leave the open list', () => !target.resultIds.includes(LOCK.id));
        });
    });
}

// Section 10.8: without logout-prompt, the three commands that end the session say so.
async function powerPrompt() {
    const session = new Gio.Settings({ schema_id: 'org.gnome.SessionManager' });
    await withPower({}, async () => {
        for (const [prompt, ending] of [[true, 'Asks first'], [false, 'Without asking']]) {
            await withSetting(session, 'logout-prompt', new GLib.Variant('b', prompt), async () => {
                for (const command of COMMANDS) {
                    const line = [LOG_OUT, RESTART, POWER_OFF].includes(command) ? ending : command.line;
                    await withOpenPopup(async (target) => {
                        await waitListed(target, command);
                        const { description } = rowParts(target, command.id);
                        assert(description === line, `${command.id} says "${description}" with logout-prompt ${prompt}`);
                    });
                }
            });
        }
    });
}

// Section 10.8 and section 8.2: a power command is not recorded, so it is not in the recent
// list or the history file.
async function powerNotRecorded() {
    await withPower({}, async (fake) => {
        await runAndWait(fake, SUSPEND);
        await runAndWait(fake, LOG_OUT);
        await withOpenPopup((target) => {
            const recent = [...target.resultIds].filter((id) => [SUSPEND.id, LOG_OUT.id].includes(id));
            assert(recent.length === 0, `the recent list holds ${recent.join(', ')}`);
        });
        const file = Gio.File.new_for_path(HISTORY_PATH);
        if (file.query_exists(null)) {
            const text = new TextDecoder().decode(file.load_contents(null)[1]);
            assert(!text.includes(SUSPEND.id) && !text.includes(LOG_OUT.id), 'the history file holds a power command');
        }
    });
}

// Section 10.8 and section 4.7: a refused call is logged by its D-Bus error name only, and
// shows no OSD.
async function powerRefused() {
    const behaviour = Object.fromEntries(COMMANDS.map(({ method }) => [method, 'refuse']));
    await withPower({ behaviour }, async (fake) => {
        for (const command of COMMANDS) {
            const before = failures(command);
            await withoutOsd(async () => {
                await runAndWait(fake, command);
                await waitFor(`the refused ${command.method} to be logged`, () => failures(command) === before + 1);
            });
        }
        assert(kompasLogLines(REFUSED_DETAIL) === 0, 'the log holds the error message');
    });
}

// Section 10.8: the call of a cancelled dialog is not logged.
async function powerCancelled() {
    await withPower({ behaviour: { Reboot: 'cancel', Shutdown: 'refuse' } }, async (fake) => {
        const before = kompasLogLines('power: restart failed');
        const refused = failures(POWER_OFF);
        await runAndWait(fake, RESTART);
        // Replies arrive in order, so the refusal after it shows that the first one was handled.
        await runAndWait(fake, POWER_OFF);
        await waitFor('the refusal to be logged', () => failures(POWER_OFF) === refused + 1);
        assert(kompasLogLines('power: restart failed') === before, 'the cancelled dialog is logged');
    });
}

// Section 10.8 and section 4.2: disable() cancels a pending call without a log line, and the
// new Kompas works.
async function powerDisablePending() {
    await withPower({ behaviour: { Lock: 'hold', Reboot: 'hold' } }, async (fake) => {
        const before = kompasLogLines('power: ');
        await runAndWait(fake, LOCK);
        await runAndWait(fake, RESTART);
        await whileDisabled(() => Promise.resolve());
        fake.release();
        await runAndWait(fake, SUSPEND);
        await assertListed(LOCK, true);
        assert(kompasLogLines('power: ') === before, 'a cancelled call is logged');
    });
}

export const powerChecks = [
    ['power-unlisted', powerUnlisted],
    ['power-calls', powerCalls],
    ['power-action-list', powerActionList],
    ['power-can-answers', powerCanAnswers],
    ['power-late-reply', powerLateReply],
    ['power-lockdown', powerLockdown],
    ['power-screen-shield', powerScreenShield],
    ['power-prompt', powerPrompt],
    ['power-not-recorded', powerNotRecorded],
    ['power-refused', powerRefused],
    ['power-cancelled', powerCancelled],
    ['power-disable-pending', powerDisablePending],
];
