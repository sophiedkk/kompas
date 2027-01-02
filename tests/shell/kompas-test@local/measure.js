// The speed measurement of docs/architecture.md section 13.6, which scripts/measure.fish
// runs in place of the checks. It logs `KOMPAS-TEST MEASURE...` lines and judges no number.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import System from 'system';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { FAST_PROVIDER, PROVIDER_XML, providerResultId, SLOW_PROVIDER, testProviders } from './fake-providers.js';
import {
    CLIENT_LIMIT_MS,
    assert,
    findActor,
    kompas,
    modifiers,
    requirePopup,
    requireTestWindows,
    say,
    sendKey,
    settings,
    tapKey,
    waitFor,
    windowAppWindows,
    WINDOW_APP_ID,
    withKeyboard,
} from './helpers.js';
import { aliases, appId, clips, historyText, quickLinks, SIZES, snippets, TARGET_ID, TARGET_NAME, writeApps } from './measure-data.js';

const RUNS = 55;
const DROPPED = 5;
// Longer than a frame at the virtual monitor's 60 Hz, so no earlier frame is still due.
const QUIET_MS = 50;
const FRAME_MS = 17;
const LIMIT_MS = 30000;
const WARM_UP = 50;
const BLOCKS = 5;
const BLOCK = 100;
const WINDOWS = 10;
// As lifecycle-checks.js: KEY_SLASH in linux/input-event-codes.h plus 8.
const SLASH_KEYCODE = 53 + 8;
const PROVIDER_RESULT = 'measure-one';
const PROVIDER_QUERY = 'kompas test app';
const PROVIDER_DELAY_MS = 150;
const CALCULATOR_ID = 'org.gnome.Calculator.desktop';
// The other invented providers. With them off, the fast one alone answers.
const OTHER_PROVIDERS = [SLOW_PROVIDER, 'kompas-provider-app.desktop', WINDOW_APP_ID, 'org.gnome.Nautilus.desktop'];

const now = () => GLib.get_monotonic_time();
const toMs = (microseconds) => microseconds / 1000;

// Resolves through `start`, or rejects after the time limit.
function within(what, start) {
    return new Promise((resolve, reject) => {
        let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LIMIT_MS, () => {
            timer = 0;
            reject(new Error(`timed out after ${LIMIT_MS} ms waiting for ${what}`));
            return GLib.SOURCE_REMOVE;
        });
        start((value) => {
            if (timer !== 0) GLib.source_remove(timer);
            resolve(value);
        });
    });
}

// The time of the first painted frame at which `condition` holds. Call it before the time of
// the start is read, so no frame is missed.
function painted(what, condition) {
    let id = 0;
    return within(what, (resolve) => {
        id = global.stage.connect('after-paint', () => {
            const end = now();
            if (condition()) resolve(end);
        });
    }).finally(() => {
        global.stage.disconnect(id);
    });
}

// Waits until the shell is idle and quiet. The random part spreads the starts over the frame,
// so no time depends on where in it the next start falls.
async function settle() {
    await within('the shell to be idle', (resolve) => global.run_at_leisure(() => resolve()));
    await new Promise((resolve) => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, QUIET_MS + GLib.random_int_range(0, FRAME_MS), () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
}

function line(label, values) {
    const sorted = values.slice(DROPPED).sort((a, b) => a - b);
    const middle = sorted.length / 2;
    const median = sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[Math.floor(middle)];
    // The nearest-rank 95th percentile.
    const p95 = sorted[Math.ceil(0.95 * sorted.length) - 1];
    say(`MEASURE|${label}|${median.toFixed(1)}|${p95.toFixed(1)}|${sorted.at(-1).toFixed(1)}`);
}

// Runs `once` 55 times; it returns one number per label.
async function sample(labels, once) {
    const values = labels.map(() => []);
    for (let run = 0; run < RUNS; run++) {
        const result = await once();
        result.forEach((value, index) => values[index].push(value));
    }
    labels.forEach((label, index) => line(label, values[index]));
}

function entryText() {
    return findActor('kompas-entry').get_text();
}

// Opens the popup and types all but the measured keystroke.
async function openWith(prefix, clipboard = false) {
    const target = requirePopup();
    let frame = painted('the popup to show', () => target.isOpen);
    if (clipboard) target.openClipboard();
    else target.open();
    assert(target.isOpen, 'the popup did not open');
    await frame;
    if (prefix !== '') {
        frame = painted('the prefix to show', () => !target.searching);
        target.setQuery(prefix);
        await frame;
        await waitFor('the providers to settle', () => !target.searching, LIMIT_MS);
    }
    await settle();
    return target;
}

async function closePopup() {
    requirePopup().close();
    await settle();
}

// A closed popup keeps its rows, so this leaves the rows of the empty query behind.
async function reset() {
    await openWith('');
    await closePopup();
}

// The shortcut, as a person presses it: Super is down before the slash.
async function openByShortcut(keyboard) {
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.PRESSED);
    await waitFor('Super to be down', () => modifiers() & Clutter.ModifierType.MOD4_MASK);
    await settle();
    const target = requirePopup();
    const frame = painted('the popup to show', () => target.isOpen);
    const start = now();
    sendKey(keyboard, Clutter.KEY_slash, Clutter.KeyState.PRESSED);
    const end = await frame;
    sendKey(keyboard, Clutter.KEY_slash, Clutter.KeyState.RELEASED);
    sendKey(keyboard, Clutter.KEY_Super_L, Clutter.KeyState.RELEASED);
    await waitFor('Super to be up', () => !(modifiers() & Clutter.ModifierType.MOD4_MASK));
    return toMs(end - start);
}

// Types the last character of `query` and returns the time to the frame that lists `id`.
async function keystroke(keyboard, query, id, done = () => true) {
    const target = await openWith(query.slice(0, -1));
    const entry = findActor('kompas-entry');
    const frame = painted('the keystroke to show', () => entry.get_text() === query && target.resultIds.includes(id) && done(target));
    // The keyval of an ASCII character is its code.
    const keyval = query.charCodeAt(query.length - 1);
    const start = now();
    sendKey(keyboard, keyval, Clutter.KeyState.PRESSED);
    const end = await frame;
    sendKey(keyboard, keyval, Clutter.KeyState.RELEASED);
    await closePopup();
    return toMs(end - start);
}

function disableProviders(ids) {
    const search = new Gio.Settings({ schema_id: 'org.gnome.desktop.search-providers' });
    const kept = search.get_strv('disabled').filter((id) => !OTHER_PROVIDERS.includes(id) && id !== CALCULATOR_ID);
    search.set_strv('disabled', [...kept, ...ids]);
}

// The time the fake provider spends in its two handlers, in microseconds.
const provider = { busy: 0 };

function replaceFastProvider() {
    const answer = (invocation, signature, value) => {
        const start = now();
        invocation.return_value(new GLib.Variant(signature, [value()]));
        provider.busy += now() - start;
    };
    const found = (terms) => (terms.join(' ') === PROVIDER_QUERY ? [PROVIDER_RESULT] : []);
    const impl = {
        GetInitialResultSetAsync([terms], invocation) {
            answer(invocation, '(as)', () => found(terms));
        },
        GetSubsearchResultSetAsync([, terms], invocation) {
            answer(invocation, '(as)', () => found(terms));
        },
        GetResultMetasAsync([ids], invocation) {
            answer(invocation, '(aa{sv})', () =>
                ids.map((id) => ({ id: new GLib.Variant('s', id), name: new GLib.Variant('s', 'Measured probe'), description: new GLib.Variant('s', 'Invented') })),
            );
        },
    };
    testProviders.fast.exported.unexport();
    provider.exported = Gio.DBusExportedObject.wrapJSObject(PROVIDER_XML, impl);
    provider.exported.export(Gio.DBus.session, '/local/kompas/TestProvider');
}

function appsSeen() {
    return Shell.AppSystem.get_default()
        .get_installed()
        .filter((app) => app.should_show()).length;
}

async function makeWindows() {
    await requireTestWindows();
    const app = Shell.AppSystem.get_default().lookup_app(WINDOW_APP_ID);
    for (let copy = 1; copy < WINDOWS / 2; copy++) app.open_new_window(-1);
    await waitFor(`${WINDOWS} windows`, () => windowAppWindows().length === WINDOWS, 3 * CLIENT_LIMIT_MS);
}

// Calls disable() and enable() of Kompas, and returns the time of enable().
async function reenable() {
    const extension = kompas().stateObj;
    extension.disable();
    await settle();
    const start = now();
    extension.enable();
    const end = now();
    const resolved = () => global.display.get_keybinding_action(SLASH_KEYCODE, Clutter.ModifierType.MOD4_MASK);
    await waitFor('Mutter to bind the shortcut', () => resolved() !== Meta.KeyBindingAction.NONE);
    await settle();
    return toMs(end - start);
}

function describeRun(size) {
    const [, log] = GLib.file_get_contents(GLib.getenv('KOMPAS_TEST_LOG'));
    const renderer = /GL_RENDERER: (.*)$/m.exec(new TextDecoder().decode(log))?.[1];
    const [, cpuinfo] = GLib.file_get_contents('/proc/cpuinfo');
    const cpu = /^model name\s*:\s*(.*)$/m.exec(new TextDecoder().decode(cpuinfo))?.[1];
    const own = settings();
    const facts = [
        ['data size', size],
        ['apps Kompas sees', appsSeen()],
        ['snippets', own.get_value('snippets').n_children()],
        ['quick links', own.get_value('quick-links').n_children()],
        ['aliases', own.get_value('aliases').n_children()],
        ['clipboard items', kompas().stateObj.clipboard.history.items.length],
        ['windows', windowAppWindows().length],
        ['GL renderer', renderer ?? 'unknown'],
        ['CPU', cpu ?? 'unknown'],
        ['GNOME Shell', Config.PACKAGE_VERSION],
    ];
    for (const [name, value] of facts) say(`MEASURE-INFO|${name}|${value}`);
}

async function prepareData() {
    const size = GLib.getenv('KOMPAS_TEST_MEASURE');
    const counts = SIZES[size];
    assert(counts, `KOMPAS_TEST_MEASURE names no size`);
    writeApps(counts.apps);
    const system = Shell.AppSystem.get_default();
    const known = () => Array.from({ length: counts.apps }, (_, index) => index).every((index) => system.lookup_app(appId(index)) !== null);
    await waitFor('the shell to know the invented apps', known, 120000);

    const own = settings();
    const list = (key, value) => assert(own.set_value(key, new GLib.Variant('a(sss)', value)), `GSettings refused ${key}`);
    list('snippets', snippets(counts.snippets));
    list('quick-links', quickLinks());
    list('aliases', aliases(counts.apps));
    const folder = GLib.build_filenamev([GLib.get_user_data_dir(), 'kompas']);
    GLib.mkdir_with_parents(folder, 0o700);
    GLib.file_set_contents(GLib.build_filenamev([folder, 'history.json']), historyText(counts.apps, Date.now()));
    own.set_boolean('clipboard-history', true);
    await waitFor('the clipboard history to follow', () => kompas().stateObj.clipboard.watching);
    for (const { content, bytes } of clips()) kompas().stateObj.clipboard.history.add(content, bytes);

    disableProviders(OTHER_PROVIDERS);
    replaceFastProvider();
    await makeWindows();
    // Reads the history file written above.
    await reenable();
    await reset();
    const target = await openWith('');
    assert(target.resultIds.length >= 5, 'the empty state lists no recent picks, so the history did not load');
    await closePopup();
    describeRun(size);
}

let prepared = null;

function prepare() {
    prepared ??= prepareData();
    return prepared;
}

// Section 13.6: enable() after disable(), and the first opening after it.
async function measureEnable() {
    await prepare();
    await withKeyboard(async (keyboard) => {
        await sample(['enable() after disable()', 'shortcut to painted popup, first after enable()'], async () => {
            const enable = await reenable();
            const first = await openByShortcut(keyboard);
            assert(requirePopup().resultIds.length >= 5, 'the history was not loaded at the first opening');
            await closePopup();
            return [enable, first];
        });
    });
}

// Section 13.6: the shortcut to the first painted frame with the popup open.
async function measureShortcut() {
    await prepare();
    await reset();
    await withKeyboard(async (keyboard) => {
        await sample(['shortcut to painted popup'], async () => {
            const time = await openByShortcut(keyboard);
            await closePopup();
            return [time];
        });
    });
}

const QUERIES = [
    ['one letter', 'm'],
    ['longer query', TARGET_NAME.split(' ')[0].toLowerCase()],
    ['two words', TARGET_NAME.toLowerCase()],
];

// Section 13.6: a keystroke to the first painted frame that lists the expected app.
async function measureKeystrokes() {
    await prepare();
    await reset();
    await withKeyboard(async (keyboard) => {
        for (const [what, query] of QUERIES) {
            await sample([`keystroke to painted app, ${what}`], async () => [await keystroke(keyboard, query, TARGET_ID)]);
        }
    });
}

// Section 13.6: a keystroke to the settled list, with one provider that answers at once.
async function measureSettled() {
    await prepare();
    await reset();
    const id = providerResultId(FAST_PROVIDER, PROVIDER_RESULT);
    disableProviders([...OTHER_PROVIDERS, CALCULATOR_ID]);
    try {
        await withKeyboard(async (keyboard) => {
            await sample(['keystroke to settled list', 'the same without the 150 ms wait and the provider'], async () => {
                let busy = 0;
                const time = await keystroke(keyboard, PROVIDER_QUERY, id, (target) => {
                    if (target.searching) return false;
                    busy = provider.busy;
                    return true;
                });
                const result = [time, time - PROVIDER_DELAY_MS - toMs(busy)];
                provider.busy = 0;
                return result;
            });
        });
    } finally {
        disableProviders(OTHER_PROVIDERS);
    }
}

function timed(call) {
    const start = now();
    call();
    return toMs(now() - start);
}

// Section 13.6: the time popup.toggle() takes to open, and setQuery() for one keystroke.
async function measureCalls() {
    await prepare();
    await reset();
    await sample(['popup.toggle() that opens'], async () => {
        const target = requirePopup();
        const frame = painted('the popup to show', () => target.isOpen);
        const time = timed(() => target.toggle());
        await frame;
        await closePopup();
        return [time];
    });
    const calls = [...QUERIES, ['2+2', '2+2'], [';', ';'], ['clipboard view', 'm']];
    for (const [what, query] of calls) {
        const clipboard = what === 'clipboard view';
        let rows = 0;
        await sample([`setQuery(), ${what}`], async () => {
            const target = await openWith(query.slice(0, -1), clipboard);
            const frame = painted('the query to show', () => entryText() === query);
            const time = timed(() => target.setQuery(query));
            await frame;
            rows = target.resultIds.length;
            await closePopup();
            return [time];
        });
        say(`MEASURE-INFO|results of setQuery(), ${what}|${rows}`);
        await reset();
    }
}

function countActors(actor) {
    return actor.get_children().reduce((total, child) => total + countActors(child), 1);
}

// The GC things in SpiderMonkey's heap dump, one line each. grep counts them, so the dump
// never enters the heap it describes.
function heapThings() {
    const path = GLib.build_filenamev([GLib.get_user_cache_dir(), 'kompas-measure-heap']);
    System.dumpHeap(path);
    const grep = Gio.Subprocess.new(['grep', '-c', '^0x[0-9a-f]* [BGW] ', path], Gio.SubprocessFlags.STDOUT_PIPE);
    const [, output] = grep.communicate_utf8(null, null);
    GLib.unlink(path);
    const count = Number(output.trim());
    assert(count > 0, 'the heap dump holds nothing grep knows');
    return count;
}

async function memory(label) {
    // The same last opening before each sample, as a closed popup keeps its rows.
    await reset();
    for (let pass = 0; pass < 2; pass++) {
        System.gc();
        await settle();
    }
    const [, rollup] = GLib.file_get_contents('/proc/self/smaps_rollup');
    const rss = Number(/^Rss:\s*(\d+) kB$/m.exec(new TextDecoder().decode(rollup))[1]) / 1024;
    say(`MEASURE-MEM|${label}|${rss.toFixed(1)}|${countActors(global.stage)}|${heapThings()}`);
}

async function openings(count) {
    const queries = ['m', TARGET_NAME.toLowerCase(), '2+2', 'marig'];
    for (let run = 0; run < count; run++) {
        const target = requirePopup();
        let frame = painted('the popup to show', () => target.isOpen);
        target.open();
        await frame;
        const query = queries[run % queries.length];
        frame = painted('the query to show', () => entryText() === query);
        target.setQuery(query);
        await frame;
        target.close();
    }
}

// Section 13.6: memory and actors after a warm-up and after each block of openings.
async function measureMemory() {
    await prepare();
    await openings(WARM_UP);
    await memory('after warm-up');
    for (let block = 1; block <= BLOCKS; block++) {
        await openings(BLOCK);
        await memory(`after ${block * BLOCK} openings`);
    }
}

export const measurements = [
    ['measure-shortcut', measureShortcut],
    ['measure-keystrokes', measureKeystrokes],
    ['measure-settled', measureSettled],
    ['measure-calls', measureCalls],
    ['measure-enable', measureEnable],
    ['measure-memory', measureMemory],
];
