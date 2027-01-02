// The windows of the test client, for checks (docs/architecture.md section 13.2).

import Shell from 'gi://Shell';

import { ALPHA_TITLE, BETA_TITLE, CLIENT_LIMIT_MS, WINDOW_APP_ID, assert, idle, waitFor } from './helpers.js';

const TEST_TITLES = [ALPHA_TITLE, BETA_TITLE];

export function windowResultId(window) {
    return `window:${window.get_id()}`;
}

export function testWindow(title) {
    return global.display.list_all_windows().find((window) => window.get_title() === title) ?? null;
}

function windowApp(window) {
    return Shell.WindowTracker.get_default().get_window_app(window)?.get_id() ?? null;
}

export function windowAppWindows() {
    return Shell.AppSystem.get_default().lookup_app(WINDOW_APP_ID)?.get_windows() ?? [];
}

// Every window with a test title, from every running copy of the client.
function testWindows() {
    return global.display.list_all_windows().filter((window) => TEST_TITLES.includes(window.get_title()));
}

// True when `windows` is one Alpha and one Beta of one client process.
function isOnePair(windows) {
    const titles = windows.map((window) => window.get_title()).sort();
    return titles.join() === TEST_TITLES.join() && windows[0].get_pid() === windows[1].get_pid();
}

export async function windowCleanup() {
    for (const window of testWindows()) window.delete(global.get_current_time());
    await waitFor('the test windows to close', () => testWindows().length === 0);
}

// Closes the windows of the window app other than Alpha and Beta.
// NOTE: shell_app_open_new_window (src/shell-app.c, tag 51.2) launches the client again, and
// that copy maps its two windows one at a time, so its windows are closed once both are mapped.
export async function closeExtraWindows({ alpha, beta }) {
    const extra = () => testWindows().filter((window) => window !== alpha && window !== beta);
    const clients = new Set(extra().map((window) => window.get_pid()));
    const mapped = (pid) => isOnePair(extra().filter((window) => window.get_pid() === pid));
    await waitFor('each extra client to map both its windows', () => [...clients].every(mapped), CLIENT_LIMIT_MS);
    for (const window of extra()) window.delete(global.get_current_time());
    await waitFor('the extra windows to close', () => extra().length === 0, CLIENT_LIMIT_MS);
}

// Returns the client's two windows, each tracked as the window app's, launching it if needed.
// NOTE: shell_app_activate_full (src/shell-app.c, tag 51.2) launches only a stopped app, so
// when the test windows are not one pair of one client, all close and the client quits first.
export async function requireTestWindows() {
    const app = Shell.AppSystem.get_default().lookup_app(WINDOW_APP_ID);
    assert(app, `${WINDOW_APP_ID} is not installed`);
    const found = testWindows();
    if (found.length > 0 && !isOnePair(found)) {
        await windowCleanup();
        await waitFor('the window client to quit', () => app.get_state() === Shell.AppState.STOPPED, CLIENT_LIMIT_MS);
    }
    const launch = testWindow(ALPHA_TITLE) === null;
    if (launch) app.activate();
    const ready = (title) => {
        const window = testWindow(title);
        return window !== null && windowApp(window) === WINDOW_APP_ID;
    };
    await waitFor('both test windows to open', () => ready(ALPHA_TITLE) && ready(BETA_TITLE), CLIENT_LIMIT_MS);
    const windows = { alpha: testWindow(ALPHA_TITLE), beta: testWindow(BETA_TITLE) };
    // Mutter focuses a new window once it is shown. A popup grab defers that focus to after the
    // grab, where it would undo a check's own focus, so the first popup waits for it.
    if (launch) {
        await waitFor('a test window to take the focus', () => [windows.alpha, windows.beta].includes(global.display.focus_window));
    }
    return windows;
}

export async function focusWindow(window) {
    window.activate(global.get_current_time());
    await waitFor(`${windowResultId(window)} to have focus`, () => global.display.focus_window === window);
    await idle();
    assert(global.display.focus_window === window, `${windowResultId(window)} lost the focus right after it took it`);
}
