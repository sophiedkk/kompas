// The power commands against the fake services, for checks (docs/architecture.md section 13.2).

import { startPowerFakes } from './fake-power.js';
import { waitFor, withOpenPopup } from './helpers.js';

export const COMMANDS = [
    { id: 'command:lock-screen', query: 'lock screen', name: 'Lock Screen', method: 'Lock', args: [], icon: 'system-lock-screen-symbolic', line: 'Locks right away' },
    { id: 'command:suspend', query: 'suspend', name: 'Suspend', method: 'Suspend', args: [], icon: 'weather-clear-night-symbolic', line: 'Suspends without asking' },
    { id: 'command:log-out', query: 'log out', name: 'Log Out', method: 'Logout', args: [0], icon: 'system-log-out-symbolic', line: 'Asks first' },
    { id: 'command:restart', query: 'restart', name: 'Restart', method: 'Reboot', args: [], icon: 'system-reboot-symbolic', line: 'Asks first' },
    { id: 'command:power-off', query: 'power off', name: 'Power Off', method: 'Shutdown', args: [], icon: 'system-shutdown-symbolic', line: 'Asks first' },
];
export const [LOCK, SUSPEND, LOG_OUT, RESTART, POWER_OFF] = COMMANDS;

// Opens the popup on the command's query and waits until the list has it, or has it not.
export async function assertListed(command, expected) {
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
