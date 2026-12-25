// The web search row (docs/architecture.md section 10.3). The harness makes an invented app
// the default for http and https, and it adds each address it opens to a file.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { SLOW_ONLY_ID, SLOW_ONLY_TERM, SLOW_PROVIDER, providerResultId, testProviders, withProviderQuery } from './fake-providers.js';
import {
    APP_ID,
    WEB_ID,
    assert,
    childNamed,
    findActor,
    findActors,
    hoverUntil,
    idle,
    kompasLogLines,
    listed,
    logLines,
    rowFor,
    searchFor,
    selectedRow,
    settings,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withPointer,
    withSetting,
} from './helpers.js';
import { historyEntries } from './history-checks.js';

const HANDLER_ID = 'kompas-web-handler.desktop';
const OPENED_PATH = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-web-opened']);
const URL_KEY = 'web-search-url';
// A space, the characters that mean something in an address and an accented letter; no app,
// window or provider matches it.
const QUERY = 'zq b&c%d#é';
const ESCAPED = 'zq%20b%26c%25d%23%C3%A9';
const INVALID_LOG = 'web search: the web-search-url setting is invalid';

// Never press Enter on the row unless this holds: another default would be a real browser.
export function assertInventedHandler() {
    for (const scheme of ['http', 'https']) {
        const id = Gio.AppInfo.get_default_for_uri_scheme(scheme)?.get_id();
        assert(id === HANDLER_ID, `the default ${scheme} handler is ${id}, not ${HANDLER_ID}`);
    }
}

export function opened() {
    if (!GLib.file_test(OPENED_PATH, GLib.FileTest.EXISTS)) return [];
    const [, bytes] = GLib.file_get_contents(OPENED_PATH);
    return new TextDecoder().decode(bytes).split('\n').filter((line) => line !== '');
}

export function forgetOpened() {
    if (GLib.file_test(OPENED_PATH, GLib.FileTest.EXISTS)) Gio.File.new_for_path(OPENED_PATH).delete(null);
}

async function listWebRowAlone(target, query) {
    target.setQuery(query);
    const label = findActor('kompas-no-results');
    await waitFor('No results above the web row', () => label.visible && target.resultIds.join() === WEB_ID);
}

// Selects the web row with Down, runs it with Enter and returns the address the handler got.
async function openFromRow(query) {
    assertInventedHandler();
    forgetOpened();
    await withOpenPopup(async (target) => {
        await listWebRowAlone(target, query);
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select the web row', () => selectedRow() === 0);
            tapKey(keyboard, Clutter.KEY_Return);
            await waitFor('Enter to close the popup', () => !target.isOpen);
        });
    });
    await waitFor('the invented handler to get an address', () => opened().length > 0);
    const lines = opened();
    forgetOpened();
    assert(lines.length === 1, `the handler got ${lines.length} addresses`);
    return lines[0];
}

// Section 10.3: the row is last, below the provider groups and outside any group.
async function webRowLast() {
    await withProviderQuery('kompasprobe', async (target) => {
        await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
        testProviders.slow.release();
        await searchFor(target, 'kompasprobe', providerResultId(SLOW_PROVIDER, 'slow-one'));
        assert(target.resultIds.filter((id) => id.startsWith('provider:')).length === 3, listed(target));
        assert(target.resultIds.at(-1) === WEB_ID, `the web row is not last: ${listed(target)}`);
        const row = rowFor(target, WEB_ID);
        const last = findActor('kompas-results-list').get_last_child();
        assert(last.contains(row) && findActors('kompas-row', last).length === 1, 'the web row is not alone at the end of the list');
        assert(childNamed(last, 'kompas-group-header') === null && !last.has_style_class_name('kompas-card'), 'the web row is in a card');
        const above = rowFor(target, target.resultIds.at(-2));
        const top = (actor) => actor.get_transformed_position()[1];
        const gap = () => top(row) - top(above) - above.height;
        await waitFor('space between the last group and the web row', () => gap() >= 10);
        const name = childNamed(row, 'kompas-row-name').text;
        assert(name === 'Search the web for “kompasprobe”', `the row reads ${name}`);
        const icon = childNamed(row, 'kompas-row-icon').gicon.get_names()[0];
        assert(icon === 'system-search-symbolic', `the icon is ${icon}`);
        assert(childNamed(row, 'kompas-row-description') === null, 'the row has a second line');
    });
}

// Section 10.3, with section 8.1: max-results cuts the apps and windows, not the web row.
async function webRowOutsideCut() {
    await withSetting(settings(), 'max-results', new GLib.Variant('u', 1), () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'Kompas Test', APP_ID);
            const local = target.resultIds.filter((id) => !id.startsWith('provider:'));
            assert(local.join() === [APP_ID, WEB_ID].join(), `max-results 1 lists ${listed(target)}`);
        }),
    );
}

// Section 10.3: with no other result no row is selected, "No results" shows between the entry
// and the row, and Enter opens nothing and leaves the popup open.
async function webRowNeverSelected() {
    assertInventedHandler();
    forgetOpened();
    await withOpenPopup(async (target) => {
        await listWebRowAlone(target, QUERY);
        assert(selectedRow() === -1, `row ${selectedRow()} is selected`);
        const row = rowFor(target, WEB_ID);
        const [entry, label] = [findActor('kompas-box').get_first_child(), findActor('kompas-no-results')];
        const y = (actor) => actor.get_transformed_position()[1];
        // A label that just became visible has no position until the next layout.
        await waitFor('the label between the entry and the row', () => y(entry) < y(label) && y(label) < y(row));
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Return);
            // Down after Enter shows that Enter was handled: the keys arrive in order.
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select the web row', () => selectedRow() === 0);
        });
        assert(target.isOpen, 'Enter closed the popup');
    });
    assert(opened().length === 0, 'Enter with no selection opened an address');
}

// Section 10.3: Down then Enter opens the default address with the escaped query, section 8.2:
// the pick is not recorded, and section 4.6: no log line holds the query.
async function webRowOpens() {
    const address = await openFromRow(QUERY);
    assert(address === `https://duckduckgo.com/?q=${ESCAPED}`, `the handler got ${address}`);
    // A later pick saves the file with every pick made before it.
    const before = historyEntries().find((entry) => entry.id === APP_ID && entry.prefix === 'kompas test')?.count ?? 0;
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Test', APP_ID);
        rowFor(target, APP_ID).emit('clicked', 1);
    });
    await waitFor('the later pick to be saved', () =>
        historyEntries().some((entry) => entry.id === APP_ID && entry.prefix === 'kompas test' && entry.count > before),
    );
    const recorded = historyEntries().filter((entry) => entry.id === WEB_ID || entry.prefix.startsWith('zq'));
    assert(recorded.length === 0, `the history holds ${recorded.length} web search entries`);
    const lines = logLines(QUERY) + logLines(ESCAPED);
    assert(lines === 0, `${lines} log lines hold the query`);
}

// Section 9.1: a valid address from the setting is used.
async function webCustomAddress() {
    const template = new GLib.Variant('s', 'http://search.invalid/find/%s?from=kompas');
    await withSetting(settings(), URL_KEY, template, async () => {
        const address = await openFromRow(QUERY);
        assert(address === `http://search.invalid/find/${ESCAPED}?from=kompas`, `the handler got ${address}`);
    });
}

// Section 10.3: an invalid setting is logged without its value, and the default is used.
async function webInvalidAddress() {
    for (const invalid of ['ftp://search.invalid/%s', 'https://search.invalid/?q=nothing']) {
        await withSetting(settings(), URL_KEY, new GLib.Variant('s', invalid), async () => {
            const before = kompasLogLines(INVALID_LOG);
            const address = await openFromRow(QUERY);
            assert(address === `https://duckduckgo.com/?q=${ESCAPED}`, `for ${invalid} the handler got ${address}`);
            await waitFor('a log line for the invalid setting', () => kompasLogLines(INVALID_LOG) === before + 1);
            assert(logLines('search.invalid') === 0, 'a log line holds the invalid address');
        });
    }
}

// Section 10.3: a launch that fails is logged by its error domain and code only.
async function webOpenFails() {
    const original = Gio.AppInfo.launch_default_for_uri_finish;
    Gio.AppInfo.launch_default_for_uri_finish = () => {
        throw new Gio.IOErrorEnum({ code: Gio.IOErrorEnum.FAILED, message: `kompas-test invented ${ESCAPED}` });
    };
    try {
        const line = 'web search: cannot open the address (g-io-error-quark 0)';
        const before = kompasLogLines(line);
        await openFromRow(QUERY);
        await waitFor('a log line for the failed launch', () => kompasLogLines(line) === before + 1);
        const lines = logLines(ESCAPED) + logLines('kompas-test invented');
        assert(lines === 0, `${lines} log lines hold the error message`);
    } finally {
        Gio.AppInfo.launch_default_for_uri_finish = original;
    }
}

// Section 10.3: a late result is selected when no row is.
async function webLateResultSelected() {
    await withProviderQuery(SLOW_ONLY_TERM, async (target) => {
        const id = providerResultId(SLOW_PROVIDER, SLOW_ONLY_ID);
        await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
        await idle();
        assert(target.resultIds.join() === WEB_ID && selectedRow() === -1, `row ${selectedRow()}; ${listed(target)}`);
        assert(!findActor('kompas-no-results').visible, 'the label shows while the slow provider runs');
        testProviders.slow.release();
        await waitFor(`${id} in the results`, () => target.resultIds.includes(id));
        assert(selectedRow() === target.resultIds.indexOf(id), `row ${selectedRow()} is selected; ${listed(target)}`);
    });
}

// Section 10.3: a web row you selected stays selected when a late result arrives.
async function webRowStaysSelected() {
    await withProviderQuery(SLOW_ONLY_TERM, async (target) => {
        const id = providerResultId(SLOW_PROVIDER, SLOW_ONLY_ID);
        await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select the web row', () => selectedRow() === 0);
        });
        testProviders.slow.release();
        await waitFor(`${id} in the results`, () => target.resultIds.includes(id));
        const web = target.resultIds.indexOf(WEB_ID);
        assert(web === 1 && selectedRow() === web, `row ${selectedRow()} is selected; ${listed(target)}`);
    });
}

// Section 10.3, with section 5.6: a hover selects the row as it does any row.
async function webRowHover() {
    await withOpenPopup(async (target) => {
        await listWebRowAlone(target, QUERY);
        await withPointer(async (pointer) => {
            await hoverUntil(pointer, rowFor(target, WEB_ID), 'the hover to select the web row', () => selectedRow() === 0);
        });
        assert(findActors('kompas-row').length === 1, listed(target));
    });
}

export const webChecks = [
    ['web-row-last', webRowLast],
    ['web-row-outside-cut', webRowOutsideCut],
    ['web-row-never-selected', webRowNeverSelected],
    ['web-row-opens', webRowOpens],
    ['web-custom-address', webCustomAddress],
    ['web-invalid-address', webInvalidAddress],
    ['web-open-fails', webOpenFails],
    ['web-late-result-selected', webLateResultSelected],
    ['web-row-stays-selected', webRowStaysSelected],
    ['web-row-hover', webRowHover],
];
