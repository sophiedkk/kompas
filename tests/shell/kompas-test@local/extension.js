// Test driver for the headless shell harness (docs/architecture.md section 13.2).
// Plain JavaScript on purpose: it is never shipped and runs without a build step.
// It logs one line per check, `KOMPAS-TEST PASS <name>` or
// `KOMPAS-TEST FAIL <name>: <reason>`, then `KOMPAS-TEST DONE`.
// Each topic file exports its checks as [name, function] pairs; no check relies on another.

import GLib from 'gi://GLib';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { actionChecks } from './action-checks.js';
import { actionsButtonChecks } from './actions-button-checks.js';
import { answerChecks } from './answer-checks.js';
import { airplaneChecks } from './airplane-checks.js';
import { aliasChecks } from './alias-checks.js';
import { bluetoothChecks } from './bluetooth-checks.js';
import { caffeineChecks } from './caffeine-checks.js';
import { cardChecks } from './card-checks.js';
import { clipboardChecks } from './clipboard-checks.js';
import { clipboardViewChecks } from './clipboard-view-checks.js';
import { commandChecks } from './command-checks.js';
import { entryChecks } from './entry-checks.js';
import { fileIndexChecks } from './file-index-checks.js';
import { startFakeCalculator } from './fake-calculator.js';
import { startScreenSaver } from './fake-power.js';
import { startTestProviders } from './fake-providers.js';
import { describe, kompas, say, waitFor } from './helpers.js';
import { highlightChecks } from './highlight-checks.js';
import { historyChecks } from './history-checks.js';
import { hotkeyChecks } from './hotkey-checks.js';
import { inputChecks } from './input-checks.js';
import { keyChecks } from './key-checks.js';
import { layoutChecks } from './layout-checks.js';
import { launchChecks } from './launch-checks.js';
import { lifecycleChecks } from './lifecycle-checks.js';
import { pageChecks } from './page-checks.js';
import { overviewChecks } from './overview-checks.js';
import { pasteChecks } from './paste-checks.js';
import { powerChecks } from './power-checks.js';
import { describePrefsProcess, endPrefsProcess } from './prefs-process.js';
import { prefsReopenChecks } from './prefs-reopen-checks.js';
import { previewChecks } from './preview-checks.js';
import { previewContentChecks } from './preview-content-checks.js';
import { providerChecks } from './provider-checks.js';
import { quickLinkChecks } from './quick-link-checks.js';
import { rtlChecks } from './rtl-checks.js';
import { scriptChecks } from './script-checks.js';
import { scriptOutputChecks } from './script-output-checks.js';
import { scriptRunChecks } from './script-run-checks.js';
import { scriptTextChecks } from './script-text-checks.js';
import { systemdThrowaway } from './fake-systemd.js';
import { scriptPrefsChecks } from './script-prefs-checks.js';
import { screenshotChecks } from './screenshot-checks.js';
import { selectionChecks } from './selection-checks.js';
import { settingsChecks } from './settings-checks.js';
import { snippetChecks } from './snippet-checks.js';
import { styleChecks } from './style-checks.js';
import { tileChecks } from './tile-checks.js';
import { systemBusThrowaway, wifiChecks } from './wifi-checks.js';
import { webChecks } from './web-checks.js';
import { windowChecks } from './window-checks.js';

const CHECKS = [
    ...lifecycleChecks,
    ...inputChecks,
    ...entryChecks,
    ...windowChecks,
    ...providerChecks,
    ...launchChecks,
    ...fileIndexChecks,
    ...answerChecks,
    ...selectionChecks,
    ...highlightChecks,
    ...historyChecks,
    ...settingsChecks,
    ...prefsReopenChecks,
    ...styleChecks,
    ...actionChecks,
    ...actionsButtonChecks,
    ...pageChecks,
    ...overviewChecks,
    ...pasteChecks,
    ...commandChecks,
    ...caffeineChecks,
    ...wifiChecks,
    ...airplaneChecks,
    ...bluetoothChecks,
    ...powerChecks,
    ...webChecks,
    ...quickLinkChecks,
    ...previewChecks,
    ...snippetChecks,
    ...scriptChecks,
    ...scriptRunChecks,
    ...scriptTextChecks,
    ...scriptOutputChecks,
    ...scriptPrefsChecks,
    ...clipboardChecks,
    ...clipboardViewChecks,
    ...cardChecks,
    ...tileChecks,
    ...layoutChecks,
    ...keyChecks,
    ...aliasChecks,
    ...hotkeyChecks,
    ...previewContentChecks,
    ...screenshotChecks,
];

// KOMPAS_TEST_ONLY=<name> runs that one check; a name no check has fails the run.
function selectedChecks() {
    const checks = GLib.getenv('KOMPAS_TEST_RTL') ? rtlChecks : CHECKS;
    const only = GLib.getenv('KOMPAS_TEST_ONLY');
    if (!only) return checks;
    const selected = checks.filter(([name]) => name === only);
    if (selected.length === 0) throw new Error(`KOMPAS_TEST_ONLY names no check: ${only}`);
    return selected;
}

// Run before every other check, which none does when one fails: a check that switches Wi-Fi on
// the host's system bus would switch the developer's own (docs/architecture.md section 10.5),
// and one that runs a script must reach the stand-in alone (section 13.2).
async function sessionIsSafe() {
    return (await passes('system-bus-throwaway', systemBusThrowaway)) && (await passes('systemd-throwaway', systemdThrowaway));
}

async function passes(name, gate) {
    try {
        await gate();
        say(`PASS ${name}`);
        return true;
    } catch (error) {
        say(`FAIL ${name}: ${describe(error)}`);
        return false;
    }
}

// A preferences process that stays after a failed check can fail every later one, so it is
// described and then ended. The next check that needs one starts it again.
async function resetPrefs(name) {
    try {
        say(`NOTE after ${name}: ${await describePrefsProcess()}`);
        await endPrefsProcess();
    } catch (error) {
        say(`NOTE after ${name}: the preferences process stays: ${describe(error)}`);
    }
}

async function runChecks() {
    const checks = selectedChecks();
    if (Main.layoutManager._startingUp) {
        await new Promise((resolve) => {
            const id = Main.layoutManager.connect('startup-complete', () => {
                Main.layoutManager.disconnect(id);
                resolve();
            });
        });
    }
    // The shell starts in the overview; the checks start from the desktop.
    Main.overview.hide();
    await waitFor('the overview to hide', () => !Main.overview.visible && !Main.overview.animationInProgress);
    await waitFor('Kompas to be active', () => kompas()?.state === ExtensionState.ACTIVE);
    if (!(await sessionIsSafe())) {
        say('DONE');
        return;
    }
    // Before the first check, so none can start the real screen saver (section 10.8).
    await startScreenSaver();
    await startTestProviders();
    await startFakeCalculator();

    for (const [name, check] of checks) {
        try {
            await check();
            say(`PASS ${name}`);
        } catch (error) {
            say(`FAIL ${name}: ${describe(error)}`);
            await resetPrefs(name);
        }
    }
    say('DONE');
}

export default class KompasTestExtension extends Extension {
    // Disabling Kompas re-enables this extension, so enable() runs more than once.
    #started = false;

    enable() {
        if (this.#started) return;
        this.#started = true;
        runChecks().catch((error) => {
            say(`FAIL harness: ${describe(error)}`);
            say('DONE');
        });
    }

    disable() {}
}
