// What other checks need of the Caffeine command (docs/architecture.md section 13.2).

import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { startSessionManager } from './fake-session-manager.js';
import { KOMPAS_UUID, assert, kompas, waitFor, waitForState, withOpenPopup, runCommand } from './helpers.js';

export const CAFFEINE_ID = 'command:caffeine';

// Runs `body` with a fake session manager, then stops it and waits until Kompas saw it go,
// which also drops a cookie the body left (section 10.5).
export async function withSessionManager(options, body) {
    const fake = await startSessionManager(options);
    try {
        await body(fake);
    } finally {
        fake.stop();
        await withOpenPopup(async (target) => {
            target.setQuery('caffeine');
            await waitFor('caffeine to leave the list', () => !target.resultIds.includes(CAFFEINE_ID));
        });
    }
}

export async function runCaffeine() {
    await runCommand({ id: CAFFEINE_ID, query: 'caffeine' });
}

// Disables Kompas while `body` runs, then enables it again.
export async function whileDisabled(body) {
    assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
    try {
        await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
        await body();
    } finally {
        Main.extensionManager.enableExtension(KOMPAS_UUID);
        await waitForState('active again', ExtensionState.ACTIVE);
    }
}
