// Helpers every topic file of the test extension shares (docs/architecture.md section 13.2).

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as OsdWindow from 'resource:///org/gnome/shell/ui/osdWindow.js';

export const KOMPAS_UUID = 'kompas@sophiedkk.github.io';
export const TOGGLE_KEY = 'kompas-toggle';
export const APP_ID = 'kompas-test-app.desktop';
export const LAUNCH_ID = 'kompas-launch-app.desktop';
export const HIDDEN_ID = 'kompas-hidden-app.desktop';
// The web search row, which every typed query lists last (section 10.3).
export const WEB_ID = 'web-search';
// tests/shell/kompas-test-window.js opens these two windows for this app.
export const WINDOW_APP_ID = 'local.kompas.TestWindow.desktop';
export const ALPHA_TITLE = 'Kompas Window Alpha';
export const BETA_TITLE = 'Kompas Window Beta';
const TEST_TITLES = [ALPHA_TITLE, BETA_TITLE];
// The client starts gjs and Gtk, which takes longer than a shell-side change.
export const CLIENT_LIMIT_MS = 30000;
// The harness writes the launch app's Exec line to create this file.
export const LAUNCH_MARKER = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-launched']);
// A check that makes Kompas code throw puts this in the message, so a log line can't carry it.
export const THROW_MARKER = 'kompas-test refused';
const WAIT_LIMIT_MS = 5000;
const POLL_MS = 20;

export function say(line) {
    console.log(`KOMPAS-TEST ${line}`);
}

export function describe(error) {
    return error instanceof Error ? error.message : String(error);
}

export function kompas() {
    return Main.extensionManager.lookup(KOMPAS_UUID);
}

export function popup() {
    return kompas()?.stateObj?.popup;
}

export function settings() {
    return kompas().stateObj.getSettings();
}

export function assert(condition, reason) {
    if (!condition) throw new Error(reason);
}

export function idle() {
    return new Promise((resolve) => {
        GLib.idle_add(GLib.PRIORITY_LOW, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

// Polls a condition until it holds or the time limit passes; never a fixed sleep.
export function waitFor(description, condition, limitMs = WAIT_LIMIT_MS) {
    return new Promise((resolve, reject) => {
        const deadline = GLib.get_monotonic_time() + limitMs * 1000;
        const poll = () => {
            let met = false;
            try {
                met = condition();
            } catch (error) {
                reject(error);
                return GLib.SOURCE_REMOVE;
            }
            if (met) {
                resolve();
                return GLib.SOURCE_REMOVE;
            }
            if (GLib.get_monotonic_time() > deadline) {
                reject(new Error(`timed out after ${limitMs} ms waiting for ${description}`));
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        };
        if (poll() === GLib.SOURCE_CONTINUE) GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, poll);
    });
}

export function requirePopup() {
    const current = popup();
    assert(current, `Kompas popup is ${current}, expected an object`);
    return current;
}

export async function waitForState(description, state) {
    await waitFor(`Kompas to become ${description}`, () => kompas().state === state);
}

export async function setFixtureState(uuid, enabled) {
    const manager = Main.extensionManager;
    assert(enabled ? manager.enableExtension(uuid) : manager.disableExtension(uuid), `the shell refused ${uuid}`);
    const state = enabled ? ExtensionState.ACTIVE : ExtensionState.INACTIVE;
    await waitFor(`${uuid} to reach state ${state}`, () => manager.lookup(uuid)?.state === state);
}

export function hasShortcut() {
    return (Main.wm._allowedKeybindings[TOGGLE_KEY] ?? 0) !== Shell.ActionMode.NONE;
}

// Returns the actors under `root`, `root` included, that `match` accepts, depth first in child order.
function walkActors(match, root = global.stage) {
    const found = [];
    const visit = (actor) => {
        if (match(actor)) found.push(actor);
        for (const child of actor.get_children()) visit(child);
    };
    visit(root);
    return found;
}

export function findActors(name, root = global.stage) {
    return walkActors((actor) => actor.name === name, root);
}

export function findActor(name) {
    const [actor] = findActors(name);
    assert(actor, `no ${name} actor on the stage`);
    return actor;
}

export function childNamed(actor, name) {
    return findActors(name, actor)[0] ?? null;
}

// Texts of the labels inside `row` that `row`'s accessible has a `type` relation to.
function relatedTexts(row, type) {
    const relation = row.get_accessible().ref_relation_set().get_relation_by_type(type);
    const targets = relation?.get_target() ?? [];
    const labels = walkActors((actor) => actor instanceof St.Label, row);
    const texts = labels.filter((label) => targets.includes(label.get_accessible())).map((label) => label.text);
    return targets.length === texts.length ? texts : [...texts, `${targets.length - texts.length} other targets`];
}

// Section 5.2: what a screen reader reads for `row`. St turns `label_actor` into a
// LABELLED_BY relation (st_widget_update_accessible_label, st-widget.c, tag 51.2).
export function accessibleParts(row) {
    assert(row.get_accessible(), `${row.name} has no accessible object`);
    return {
        labelledBy: relatedTexts(row, Atk.RelationType.LABELLED_BY).join(', '),
        labelActor: row.label_actor?.text ?? null,
        describedBy: relatedTexts(row, Atk.RelationType.DESCRIBED_BY).join(', '),
        description: row.get_accessible().get_description(),
    };
}

// Kompas names its actors `kompas-*` and its classes `Kompas*`. A looser match would also hit
// the overview tile labelled "Kompas Test App".
export function kompasActors() {
    const labels = (actor) => [actor.name, actor.style_class, actor.constructor.name];
    return walkActors((actor) => labels(actor).some((label) => /^(kompas[-_.]|Kompas[A-Z])/.test(label ?? ''))).map((actor) =>
        labels(actor).join(' ').trim(),
    );
}

// Counts the lines of the shell's log that hold every word. GJS freezes `console`, so the log
// is the only place to see a warning.
export function logLines(...words) {
    const path = GLib.getenv('KOMPAS_TEST_LOG');
    assert(path, 'KOMPAS_TEST_LOG is not set');
    const [, bytes] = GLib.file_get_contents(path);
    return new TextDecoder()
        .decode(bytes)
        .split('\n')
        .filter((line) => words.every((word) => line.includes(word))).length;
}

export function kompasLogLines(word) {
    return logLines('[Kompas]', word);
}

export async function withOpenPopup(body) {
    const target = requirePopup();
    target.open();
    await waitFor('the popup to open', () => target.isOpen);
    try {
        return await body(target);
    } finally {
        target.close();
    }
}

export async function searchFor(target, query, expectedId) {
    target.setQuery(query);
    try {
        await waitFor(`${expectedId} in the results`, () => target.resultIds.includes(expectedId));
    } catch (error) {
        throw new Error(`${describe(error)}; results: [${[...target.resultIds].join(', ')}]`);
    }
}

export function listed(target) {
    return `results: [${[...target.resultIds].join(', ')}]`;
}

export function firstRow() {
    return findActors('kompas-row')[0];
}

export function selectedRow() {
    return findActors('kompas-row').findIndex((row) => row.has_style_pseudo_class('selected'));
}

export function rowFor(target, id) {
    const index = target.resultIds.indexOf(id);
    const row = findActors('kompas-row')[index];
    assert(row, `no kompas-row actor for ${id}`);
    return row;
}

// Positions and sizes read from a row are only right once the stage has allocated it.
export async function waitForLayout(target, ids) {
    await waitFor(`rows laid out: ${ids.join(', ')}`, () => ids.every((id) => rowFor(target, id).has_allocation()));
}

// The stage x where a part of the row starts, or null when the row lacks it.
function startX(row, name) {
    const part = childNamed(row, name);
    return part === null ? null : part.get_transformed_position()[0];
}

export function rowParts(target, id) {
    const row = rowFor(target, id);
    // A tile shows no description; it is the description of its accessible object (section 5.12).
    const description = isTile(row) ? row.get_accessible().get_description() || null : (childNamed(row, 'kompas-row-description')?.text ?? null);
    return {
        description,
        iconX: startX(row, 'kompas-row-icon'),
        textX: startX(row, 'kompas-row-text'),
    };
}

export function modifiers() {
    return global.get_pointer()[2];
}

// NOTE: meta_virtual_input_device_native_dispose (meta-virtual-input-device-native.c, Mutter
// 51.2) clears impl_state at once, so an event still queued on the input thread dereferences
// NULL (SIGSEGV in notify_keyval_in_impl, for example). Settle before disposing.

// Each settle step sends one last event and waits for its effect, so every earlier one is done.
// The modifier state is seat-wide and polled, so a modifier the body pressed could show its own
// press or release instead: the keyboard settles with a modifier it never sent.
export const SETTLE_MODIFIERS = [
    [Clutter.KEY_Shift_L, Clutter.ModifierType.SHIFT_MASK, 'Shift'],
    [Clutter.KEY_Alt_L, Clutter.ModifierType.MOD1_MASK, 'Alt'],
];

// The keyvals each virtual keyboard sent, for settleKeyboard.
export const sentKeyvals = new WeakMap();

export async function settleKeyboard(keyboard) {
    const sent = sentKeyvals.get(keyboard) ?? new Set();
    const settle = SETTLE_MODIFIERS.find(([keyval]) => !sent.has(keyval));
    assert(settle, 'the keyboard sent every settle modifier, so none can show that its events are done');
    const [keyval, mask, name] = settle;
    sendKey(keyboard, keyval, Clutter.KeyState.PRESSED);
    await waitFor(`${name} to be down`, () => modifiers() & mask);
    sendKey(keyboard, keyval, Clutter.KeyState.RELEASED);
    await waitFor(`${name} to be up`, () => !(modifiers() & mask));
}

async function settlePointer(pointer) {
    if (modifiers() & Clutter.ModifierType.BUTTON1_MASK) sendButton(pointer, Clutter.ButtonState.RELEASED);
    const [x, y] = global.get_pointer();
    const last = x > 0 ? x - 1 : x + 1;
    // Sent once, unlike movePointer(): a second move to the same place could still be queued
    // when the position shows.
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), last, y);
    await waitFor('the last pointer move', () => global.get_pointer()[0] === last);
    await waitFor('the button to be up', () => !(modifiers() & Clutter.ModifierType.BUTTON1_MASK));
}

// NOTE: js/ui/keyboard.js (tag 51.2) drives the on-screen keyboard the same way: a virtual
// device from the default seat, notify_keyval with microsecond times, run_dispose to release.
async function withDevice(type, body) {
    const seat = global.stage.context.get_backend().get_default_seat();
    const device = seat.create_virtual_device(type);
    try {
        return await body(device);
    } finally {
        try {
            if (type === Clutter.InputDeviceType.KEYBOARD_DEVICE) await settleKeyboard(device);
            else await settlePointer(device);
        } finally {
            device.run_dispose();
        }
    }
}

export function withKeyboard(body) {
    return withDevice(Clutter.InputDeviceType.KEYBOARD_DEVICE, body);
}

export function withPointer(body) {
    return withDevice(Clutter.InputDeviceType.POINTER_DEVICE, body);
}

export function sendKey(keyboard, keyval, state) {
    if (!sentKeyvals.has(keyboard)) sentKeyvals.set(keyboard, new Set());
    sentKeyvals.get(keyboard).add(keyval);
    keyboard.notify_keyval(GLib.get_monotonic_time(), keyval, state);
}

export function tapKey(keyboard, keyval) {
    sendKey(keyboard, keyval, Clutter.KeyState.PRESSED);
    sendKey(keyboard, keyval, Clutter.KeyState.RELEASED);
}

// Super+slash is the schema default of kompas-toggle.
export function pressShortcut(keyboard) {
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, Clutter.KEY_slash);
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
}

export function ctrlEnter(keyboard) {
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, Clutter.KEY_Return);
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
}

// An app or command stands as a tile in the row of icons (section 5.12).
export function isTile(row) {
    return row.has_style_class_name('kompas-tile');
}

// The arrow that moves the selection one step from result `from` towards result `to`: Right
// and Left along the icons, mirrored right to left, and Down and Up elsewhere (section 5.12).
function arrowTowards(rows, from, to) {
    const forward = to > from;
    if (from >= 0 && isTile(rows[from]) && isTile(rows[to])) {
        const rtl = findActor('kompas-results-list').get_text_direction() === Clutter.TextDirection.RTL;
        return forward === rtl ? Clutter.KEY_Left : Clutter.KEY_Right;
    }
    return forward ? Clutter.KEY_Down : Clutter.KEY_Up;
}

// Moves the selection from the selected result, or none, to the result of `id` with the keys.
export async function selectResult(keyboard, target, id) {
    const index = target.resultIds.indexOf(id);
    assert(index !== -1, `${id} is not listed: [${[...target.resultIds].join(', ')}]`);
    for (let step = 0; selectedRow() !== index; step++) {
        const from = selectedRow();
        assert(step <= 2 * target.resultIds.length, `the keys did not reach row ${index}, row ${from} is selected`);
        tapKey(keyboard, arrowTowards(findActors('kompas-row'), from, index));
        await waitFor(`the selection to leave row ${from} towards row ${index}`, () => selectedRow() !== from);
    }
    return index;
}

// The first absolute motion of a new virtual pointer lands at y 0, so the motion is sent twice.
export async function movePointer(pointer, x, y) {
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    await waitFor(`the pointer to reach ${x},${y}`, () => {
        const [px, py] = global.get_pointer();
        return px === x && py === y;
    });
}

// NOTE: docs/architecture.md section 13.2: clutter_actor_pick (clutter-actor.c, Mutter 51.2)
// skips a new row until the next frame stores its paint volume, so a press waits for the pick.
export async function moveToCentre(pointer, actor) {
    await waitFor('the row to be allocated', () => actor.has_allocation());
    const extents = actor.get_transformed_extents();
    const x = Math.floor(extents.get_x() + extents.get_width() / 2);
    const y = Math.floor(extents.get_y() + extents.get_height() / 2);
    await movePointer(pointer, x, y);
    await waitFor('the row to be under the pointer', () => actor.contains(global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y)));
}

// The headless shell can keep a virtual pointer's motion queued until another event arrives,
// so this moves the pointer 4 px to and fro over `actor` until `condition` holds. A failure says
// where the pointer is, what lies under it and how `actor` is laid out.
export async function hoverUntil(pointer, actor, description, condition) {
    await moveToCentre(pointer, actor);
    const [x, y] = global.get_pointer();
    let step = 0;
    try {
        await waitFor(description, () => {
            if (condition()) return true;
            step = step === 0 ? 4 : 0;
            pointer.notify_absolute_motion(GLib.get_monotonic_time(), x + step, y);
            return false;
        });
    } catch (error) {
        throw new Error(`${error.message}; ${hoverState(actor)}`);
    }
}

function hoverState(actor) {
    const [x, y] = global.get_pointer();
    const under = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
    const on = actor.get_stage() !== null;
    const extents = on ? actor.get_transformed_extents() : null;
    const place = extents === null ? 'off the stage' : `at ${extents.get_x()},${extents.get_y()}, ${extents.get_width()} by ${extents.get_height()} px`;
    return `pointer at ${x},${y} over ${under?.name ?? under}, ${actor.name} ${actor.mapped ? 'mapped' : 'not mapped'} ${place}`;
}

export function sendButton(pointer, state, button = Clutter.BUTTON_PRIMARY) {
    pointer.notify_button(GLib.get_monotonic_time(), button, state);
}

export function click(pointer, button = Clutter.BUTTON_PRIMARY) {
    sendButton(pointer, Clutter.ButtonState.PRESSED, button);
    sendButton(pointer, Clutter.ButtonState.RELEASED, button);
}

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

// The app source answers with the apps of `ids` alone while `body` runs, so a command keeps
// its place in the row of icons however many apps match (section 5.12). It patches the
// prototype of the class Kompas uses (section 13.2).
export async function withAppsOnly(ids, body) {
    const { AppSource } = await import(`${kompas().dir.get_uri()}/sources/apps.js`);
    const original = AppSource.prototype.answer;
    AppSource.prototype.answer = function () {
        const answer = original.call(this);
        return { ...answer, results: answer.results.filter(({ item }) => ids.includes(item.id)) };
    };
    try {
        await body();
    } finally {
        AppSource.prototype.answer = original;
    }
}

// The empty state setting (docs/architecture.md section 5.7); Kompas reads it when the popup opens.
export function withEmptyState(value, body) {
    return withSetting(settings(), 'empty-state', new GLib.Variant('s', value), body);
}

// Sets `key` to `value` while `body` runs, then restores the old value.
export async function withSetting(settings, key, value, body) {
    const old = settings.get_value(key);
    // GSettings refuses a value outside the key's type or range and keeps the old one.
    assert(settings.set_value(key, value), `GSettings refused ${value.print(true)} for ${key}`);
    try {
        await body();
    } finally {
        settings.set_value(key, old);
    }
}

export const HISTORY_PATH = GLib.build_filenamev([GLib.get_user_data_dir(), 'kompas', 'history.json']);

export function historyEntries() {
    if (!GLib.file_test(HISTORY_PATH, GLib.FileTest.EXISTS)) return [];
    const [, bytes] = GLib.file_get_contents(HISTORY_PATH);
    // NOTE: _g_local_file_output_stream_replace (gio/glocalfileoutputstream.c, GLib 2.90.2)
    // writes a file that did not exist in place, so the first save leaves it empty for a moment.
    return bytes.length === 0 ? [] : JSON.parse(new TextDecoder().decode(bytes)).entries;
}

// Section 8.5: earlier checks pick results, so an action list ends with Forget Picks exactly
// where the history file holds an entry for the result that applies to the query. This asserts
// that and returns the other labels.
export function actionsBeforeForget(labels, id, query) {
    const prefix = query.toLowerCase();
    const picked = historyEntries().some((entry) => entry.id === id && entry.prefix.startsWith(prefix));
    const at = picked ? labels.length - 1 : -1;
    assert(labels.indexOf('Forget Picks') === at, `${id} ${picked ? 'has' : 'has no'} picks for "${query}", and the actions are [${labels.join(', ')}]`);
    return picked ? labels.slice(0, -1) : labels;
}

export async function setHighContrast(enabled) {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.a11y.interface' });
    settings.set_boolean('high-contrast', enabled);
    await waitFor(`high contrast to be ${enabled ? 'on' : 'off'}`, () => St.Settings.get().high_contrast === enabled);
}

// The user session mode prefers dark; prefer-light gives the light style (getStyleVariant in
// js/ui/main.js, tag 51.2). The shell reloads its theme only when the style changes between
// light and dark, so only such a change waits for the reload.
export async function setColorScheme(scheme) {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    const old = settings.get_string('color-scheme');
    if (old === scheme) return;
    if ((old === 'prefer-light') === (scheme === 'prefer-light')) {
        settings.set_string('color-scheme', scheme);
        return;
    }
    const context = St.ThemeContext.get_for_stage(global.stage);
    let reloaded = false;
    const id = context.connect('changed', () => {
        reloaded = true;
    });
    try {
        settings.set_string('color-scheme', scheme);
        await waitFor(`the theme to reload for ${scheme}`, () => reloaded);
    } finally {
        context.disconnect(id);
    }
}

// The relative luminance of a colour (WCAG 2.x), from channels of 0 to 255.
function luminance(color) {
    const channel = (value) => {
        const unit = value / 255;
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(color.red) + 0.7152 * channel(color.green) + 0.0722 * channel(color.blue);
}

// `color` as it looks on the opaque `background`.
export function blend(color, background) {
    const part = color.alpha / 255;
    const mix = (channel) => color[channel] * part + background[channel] * (1 - part);
    return { red: mix('red'), green: mix('green'), blue: mix('blue') };
}

export function contrast(text, background) {
    const shown = blend(text, background);
    const [high, low] = [luminance(shown), luminance(background)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
}

const MEDIA_KEYS = 'org.gnome.settings-daemon.plugins.media-keys';
const CUSTOM_KEYS = ['name', 'command', 'binding'];

// Adds an invented custom shortcut in the throwaway settings while `body` runs, then removes it.
export async function withCustomShortcut(path, name, accelerator, body) {
    const mediaKeys = new Gio.Settings({ schema_id: MEDIA_KEYS });
    const custom = new Gio.Settings({ schema_id: `${MEDIA_KEYS}.custom-keybinding`, path });
    const list = mediaKeys.get_strv('custom-keybindings');
    try {
        custom.set_string('name', name);
        custom.set_string('command', 'true');
        custom.set_string('binding', accelerator);
        mediaKeys.set_strv('custom-keybindings', [...list, path]);
        await body();
    } finally {
        mediaKeys.set_strv('custom-keybindings', list);
        for (const key of CUSTOM_KEYS) custom.reset(key);
    }
}

const PORTAL_SCHEMA = 'org.gnome.settings-daemon.global-shortcuts';
export const PORTAL_DESCRIPTION = 'Invented portal description';

// The `shortcuts` value of an invented portal app; `entries` are [id, accelerator] pairs.
export function portalShortcuts(entries) {
    return new GLib.Variant(
        'a(sa{sv})',
        entries.map(([id, accelerator]) => [
            id,
            { description: new GLib.Variant('s', PORTAL_DESCRIPTION), shortcuts: new GLib.Variant('as', [accelerator]) },
        ]),
    );
}

// Writes an invented app's portal shortcuts where gnome-control-center stores the ones the
// user approved (docs/architecture.md section 9.2) while `body` runs, then removes them.
// `body` gets the app's settings, to change the shortcuts mid-check.
export async function withPortalShortcuts(appId, entries, body) {
    const list = new Gio.Settings({ schema_id: PORTAL_SCHEMA });
    const app = new Gio.Settings({ schema_id: `${PORTAL_SCHEMA}.application`, path: `/org/gnome/settings-daemon/global-shortcuts/${appId}/` });
    const apps = list.get_strv('applications');
    try {
        app.set_value('shortcuts', portalShortcuts(entries));
        list.set_strv('applications', [...apps, appId]);
        await body(app);
    } finally {
        list.set_strv('applications', apps);
        app.reset('shortcuts');
    }
}

// Reads the clipboard until it holds `expected`; St.Clipboard answers asynchronously.
export async function clipboardHolds(expected) {
    let latest = null;
    let pending = false;
    await waitFor(`the clipboard to hold ${JSON.stringify(expected)}`, () => {
        if (!pending) {
            pending = true;
            St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_clipboard, text) => {
                latest = text;
                pending = false;
            });
        }
        return latest === expected;
    });
}

export function setClipboard(text) {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
}

// Section 7.2: the OSD of a paste-back fallback. The harness runs with LANG=C.UTF-8.
const COPIED_LABEL = 'Copied to clipboard';
const COPIED_ICON = 'edit-copy-symbolic';

// The OSD windows on screen, each as its label text (null without one) and icon names. It
// only reads the actors OsdWindow in js/ui/osdWindow.js (tag 51.2) adds to the UI group.
function shownOsds() {
    return Main.layoutManager.uiGroup
        .get_children()
        .filter((actor) => actor instanceof OsdWindow.OsdWindow && actor.visible)
        .map((osd) => {
            const [label] = walkActors((actor) => actor instanceof St.Label && actor.visible, osd);
            const [icon] = walkActors((actor) => actor instanceof St.Icon, osd);
            return { label: label?.text ?? null, icons: icon?.gicon?.get_names?.() ?? [] };
        });
}

// An OSD of an earlier check hides within 1.6 s (HIDE_TIMEOUT and FADE_TIME in osdWindow.js).
function noOsdShows() {
    return waitFor('earlier OSD windows to hide', () => shownOsds().length === 0);
}

// Runs `body`, which ends once Kompas decided on its message, and fails when an OSD shows.
export async function withoutOsd(body) {
    await noOsdShows();
    await body();
    const shown = shownOsds();
    assert(shown.length === 0, `an OSD shows ${JSON.stringify(shown)}`);
}

// Runs `body` and waits for the one OSD with `label`, which shows `icon`. It returns what the
// OSD says (section 10.1).
export async function withOsd(label, icon, body) {
    await noOsdShows();
    await body();
    await waitFor(`the "${label}" OSD`, () => shownOsds().some((osd) => osd.label === label));
    const shown = shownOsds();
    assert(shown.length === 1, `${shown.length} OSD windows show ${JSON.stringify(shown)}`);
    assert(shown[0].icons.includes(icon), `the OSD shows the icons ${JSON.stringify(shown[0].icons)}`);
    return shown[0].label;
}

// Runs `body` and waits for the one OSD of a paste-back fallback, which never names `text`.
export async function withCopiedMessage(text, body) {
    const label = await withOsd(COPIED_LABEL, COPIED_ICON, body);
    assert(!label.includes(text), 'the OSD shows the copied text');
}

export const PREFS_APP = 'org.gnome.Shell.Extensions';
// The preferences process starts gjs, Gtk and libadwaita, like the window client.
export const PREFS_LIMIT_MS = 30000;

// Runs `body` with `said`, the texts and politeness the popup asks a screen reader to read.
export async function withAnnouncements(body) {
    const accessible = findActor('kompas-box').get_accessible();
    const said = [];
    const watch = accessible.connect('notification', (_accessible, text, politeness) => said.push({ text, politeness }));
    try {
        await body(said);
    } finally {
        accessible.disconnect(watch);
    }
}

// Calls `seen` before each OpenExtensionPrefs call of the shell process, which still goes out.
// Returns the function that ends it.
export function onPrefsCall(seen) {
    const bus = Gio.DBus.session;
    bus.call = (...args) => {
        if (args[3] === 'OpenExtensionPrefs') seen();
        return Object.getPrototypeOf(bus).call.apply(bus, args);
    };
    return () => {
        delete bus.call;
    };
}

export function prefsWindows() {
    return global
        .get_window_actors()
        .map((actor) => actor.meta_window)
        .filter((window) => window.get_gtk_application_id() === PREFS_APP || window.get_wm_class() === PREFS_APP);
}

export async function closePrefsWindows() {
    for (const window of prefsWindows()) window.delete(global.display.get_current_time_roundtrip());
    await waitFor('the preferences window to close', () => prefsWindows().length === 0, PREFS_LIMIT_MS);
}

// The activated preferences service needs the compositor's display, which a desktop
// session passes to the bus; the harness has no session manager, so the check does.
export function passDisplay(connection) {
    const names = ['WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR'];
    const environment = {};
    for (const name of names) {
        const value = GLib.getenv(name);
        if (value !== null) environment[name] = value;
    }
    return new Promise((resolve, reject) => {
        connection.call(
            'org.freedesktop.DBus',
            '/org/freedesktop/DBus',
            'org.freedesktop.DBus',
            'UpdateActivationEnvironment',
            new GLib.Variant('(a{ss})', [environment]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (source, result) => {
                try {
                    source.call_finish(result);
                    resolve();
                } catch (error) {
                    reject(error);
                }
            },
        );
    });
}
