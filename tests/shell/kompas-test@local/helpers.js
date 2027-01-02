// Helpers every topic file of the test extension shares (docs/architecture.md section 13.2).

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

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
export function walkActors(match, root = global.stage) {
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

// Super+K is the schema default of kompas-toggle.
export function pressShortcut(keyboard) {
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, Clutter.KEY_k);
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

// Waits `milliseconds` for something that must not happen, for example past the 100 ms of rest
// before the pane reads a file, or the 150 ms before the providers are asked.
export function waitOut(milliseconds) {
    const end = GLib.get_monotonic_time() + milliseconds * 1000;
    const limit = Math.max(WAIT_LIMIT_MS, milliseconds + 2000);
    return waitFor(`${milliseconds} ms to pass`, () => GLib.get_monotonic_time() > end, limit);
}

export function badgeText(target, id) {
    return childNamed(rowFor(target, id), 'kompas-row-badge')?.text ?? null;
}

export function rowText(target, id, name) {
    return childNamed(rowFor(target, id), name)?.text ?? null;
}

export function actionLabels() {
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label').text);
}

export async function openActionList(keyboard, target, id) {
    await selectResult(keyboard, target, id);
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor('the action list', () => actionLabels().length > 0);
}

export async function runCommand(command) {
    await withOpenPopup(async (target) => {
        await searchFor(target, command.query, command.id);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, command.id);
            tapKey(keyboard, Clutter.KEY_Return);
        });
        await waitFor('the popup to close after Enter', () => !target.isOpen);
    });
}

// Holds `modifiers` around one tap of `key`.
export function tapWith(keyboard, modifiers, key) {
    for (const modifier of modifiers) sendKey(keyboard, modifier, Clutter.KeyState.PRESSED);
    tapKey(keyboard, key);
    for (const modifier of modifiers) sendKey(keyboard, modifier, Clutter.KeyState.RELEASED);
}

export function extents(actor) {
    const rect = actor.get_transformed_extents();
    const [x, y, width, height] = [rect.get_x(), rect.get_y(), rect.get_width(), rect.get_height()];
    return { x, y, width, height, right: x + width, bottom: y + height };
}

export function popupEntry() {
    return findActor('kompas-entry');
}

export function noResultsText() {
    const label = findActor('kompas-no-results');
    return label.visible ? label.text : null;
}

// Every text an actor on the stage shows or holds for a screen reader.
export function stageTexts() {
    const texts = [];
    const visit = (actor) => {
        for (const value of [actor.text, actor.accessible_name, actor.hint_text]) {
            if (typeof value === 'string') texts.push(value);
        }
        for (const child of actor.get_children()) visit(child);
    };
    visit(global.stage);
    return texts;
}

export function historyText() {
    if (!GLib.file_test(HISTORY_PATH, GLib.FileTest.EXISTS)) return '';
    return new TextDecoder().decode(GLib.file_get_contents(HISTORY_PATH)[1]);
}

// A new enable() makes a new, unconnected index client.
export async function restartKompas() {
    await setFixtureState(KOMPAS_UUID, false);
    await setFixtureState(KOMPAS_UUID, true);
    assert(kompas().state === ExtensionState.ACTIVE, 'Kompas did not come back');
}

export function overviewSettled(shown) {
    return () => Main.overview.visible === shown && !Main.overview.animationInProgress;
}

export function markerExists() {
    return GLib.file_test(LAUNCH_MARKER, GLib.FileTest.EXISTS);
}

export function hasOwner(connection, name) {
    const [owned] = connection.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner', new GLib.Variant('(s)', [name]), null, Gio.DBusCallFlags.NONE, -1, null).deepUnpack();
    return owned;
}

// Clicks `button` where the pointer is and waits until the popup saw the release.
export async function clickAndWait(pointer, button) {
    const root = findActor('kompas-popup');
    let released = false;
    const id = root.connect('captured-event', (_actor, event) => {
        if (event.type() === Clutter.EventType.BUTTON_RELEASE) released = true;
        return Clutter.EVENT_PROPAGATE;
    });
    try {
        click(pointer, button);
        await waitFor(`button ${button} to reach the popup`, () => released);
    } finally {
        root.disconnect(id);
    }
    // Kompas defers a secondary click's action list to an idle callback of default priority.
    await idle();
}
