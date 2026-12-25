// Quick link rows (docs/architecture.md section 10.7), opened through the invented handler of
// web-checks.js. Every name and address here is invented or one of the schema's defaults.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    APP_ID,
    HISTORY_PATH,
    WEB_ID,
    assert,
    childNamed,
    kompasLogLines,
    listed,
    logLines,
    rowFor,
    searchFor,
    selectedRow,
    settings,
    tapKey,
    waitFor,
    withEmptyState,
    withKeyboard,
    withOpenPopup,
    withSetting,
} from './helpers.js';
import { historyEntries } from './history-checks.js';
import { assertInventedHandler, forgetOpened, opened } from './web-checks.js';

const LINKS_KEY = 'quick-links';
const SEARCH_ID = 'link-search';
const WIKIPEDIA = 'https://en.wikipedia.org/w/index.php?search=%s';
const GITHUB = 'https://github.com/search?q=%s';
const OSM = 'https://www.openstreetmap.org/search?query=%s';
// The characters that mean something in an address, a pattern or a format, and an accent.
const TEXT = 'zq b&c%s$1 é';
const ESCAPED = 'zq%20b%26c%25s%241%20%C3%A9';

export function linkId(address) {
    return `link:${GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, address, -1).slice(0, 16)}`;
}

function withLinks(entries, body) {
    return withSetting(settings(), LINKS_KEY, new GLib.Variant('a(sss)', entries), body);
}

function rowText(target, id, name) {
    return childNamed(rowFor(target, id), name)?.text ?? null;
}

// Runs the selected row with Enter and returns the address the handler got.
async function enterOpens(target) {
    forgetOpened();
    await withKeyboard(async (keyboard) => {
        tapKey(keyboard, Clutter.KEY_Return);
        await waitFor('Enter to close the popup', () => !target.isOpen);
    });
    await waitFor('the invented handler to get an address', () => opened().length > 0);
    const lines = opened();
    forgetOpened();
    assert(lines.length === 1, `the handler got ${lines.length} addresses`);
    return lines[0];
}

// A later pick saves the file with every pick made before it.
async function savedHistory() {
    const count = () => historyEntries().find((entry) => entry.id === APP_ID && entry.prefix === 'kompas test')?.count ?? 0;
    const before = count();
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Test', APP_ID);
        rowFor(target, APP_ID).emit('clicked', 1);
    });
    await waitFor('the later pick to be saved', () => count() > before);
    return historyEntries();
}

// Section 10.7: the search through a link is first and selected, and Enter opens its address
// with the encoded text; it is not recorded and no log line holds what was typed.
async function linkSearchOpens() {
    assertInventedHandler();
    await withOpenPopup(async (target) => {
        await searchFor(target, `!w ${TEXT}`, SEARCH_ID);
        assert(target.resultIds[0] === SEARCH_ID && target.resultIds.at(-1) === WEB_ID, listed(target));
        assert(selectedRow() === 0, `row ${selectedRow()} is selected, not the search through the link`);
        const name = rowText(target, SEARCH_ID, 'kompas-row-name');
        assert(name === `Search Wikipedia for “${TEXT}”`, `the row reads ${name}`);
        assert(rowText(target, SEARCH_ID, 'kompas-row-description') === null, 'the row has a second line');
        const address = await enterOpens(target);
        assert(address === WIKIPEDIA.replace('%s', () => ESCAPED), `the handler got ${address}`);
    });
    const entries = await savedHistory();
    const recorded = entries.filter((entry) => entry.id === SEARCH_ID || entry.prefix.startsWith('!w'));
    assert(recorded.length === 0, `the history holds ${recorded.length} searches through a link`);
    const lines = logLines(TEXT) + logLines(ESCAPED);
    assert(lines === 0, `${lines} log lines hold the text`);
}

// Section 10.7: `!` and the start of a keyword list those links first, sorted by keyword.
async function linkPrefixLists() {
    await withOpenPopup(async (target) => {
        await searchFor(target, '!', linkId(WIKIPEDIA));
        const all = [GITHUB, OSM, WIKIPEDIA].map(linkId);
        assert(target.resultIds.slice(0, 3).join() === all.join(), `! lists ${listed(target)}`);
        assert(target.resultIds.filter((id) => id.startsWith('link:')).length === 3, `! repeats a link: ${listed(target)}`);
        assert(selectedRow() === 0, `row ${selectedRow()} is selected`);
        const line = rowText(target, linkId(WIKIPEDIA), 'kompas-row-description');
        assert(line === '!w', `the description is ${line}`);

        await searchFor(target, '!O', linkId(OSM));
        await waitFor('the other links to go', () => target.resultIds.filter((id) => id.startsWith('link:')).join() === linkId(OSM));
        assert(target.resultIds[0] === linkId(OSM), listed(target));
    });
}

// Section 10.7: a keyword no link has, or text for a link without %s, leaves only the web row.
async function linkUnknownKeyword() {
    await withLinks([['Invented Board', 'ib', 'https://board.invalid/']], () =>
        withOpenPopup(async (target) => {
            for (const query of ['!zzq zqlighthouse', '!ib zqlighthouse', '!zzq']) {
                target.setQuery(query);
                await waitFor(`only the web row for ${query}`, () => target.resultIds.join() === WEB_ID);
                assert(selectedRow() === -1, `row ${selectedRow()} is selected for ${query}`);
            }
        }),
    );
}

// Section 10.7: a link matches by name and ranks after an app on a tie, whatever the names.
async function linkRanksAfterApp() {
    const address = 'https://aardvark.invalid/';
    await withLinks([['Kompas Test Aardvark', '', address]], () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'mpas test a', linkId(address));
            const app = target.resultIds.indexOf(APP_ID);
            const link = target.resultIds.indexOf(linkId(address));
            assert(app !== -1 && app < link, listed(target));
            const description = childNamed(rowFor(target, linkId(address)), 'kompas-row-description');
            assert(description === null, 'a link without a keyword has a description');
        }),
    );
}

// Section 10.7: a link found by name opens with nothing in place of %s, is recorded under the
// hash of its address and shows in the recent list, also under a new name.
async function linkByNameRecorded() {
    assertInventedHandler();
    const address = 'https://atlas.invalid/find?q=%s';
    const id = linkId(address);
    await withLinks([['Zyxw Invented Atlas', 'za', address]], async () => {
        await withOpenPopup(async (target) => {
            await searchFor(target, 'zyxw', id);
            assert(target.resultIds[0] === id && selectedRow() === 0, `row ${selectedRow()}; ${listed(target)}`);
            const got = await enterOpens(target);
            assert(got === 'https://atlas.invalid/find?q=', `the handler got ${got}`);
        });
        const entries = await savedHistory();
        assert(entries.some((entry) => entry.id === id && entry.prefix === 'zyxw'), 'the pick is not recorded');
        const [, bytes] = GLib.file_get_contents(HISTORY_PATH);
        const file = new TextDecoder().decode(bytes);
        assert(!file.includes('atlas.invalid') && !file.includes('Invented Atlas'), 'the history holds the name or the address');
    });
    await withLinks([['Zyxw Renamed Atlas', '', address]], () =>
        withEmptyState('recent', () =>
            withOpenPopup(async (target) => {
                await searchFor(target, '', id);
                const name = rowText(target, id, 'kompas-row-name');
                assert(name === 'Zyxw Renamed Atlas', `the recent row reads ${name}`);
            }),
        ),
    );
    assert(logLines('atlas.invalid') === 0, 'a log line holds the address');
}

// Section 10.7: the shell skips an entry that breaks a rule and logs a count, never a value.
async function linkInvalidSkipped() {
    const good = 'https://good.invalid/';
    const entries = [
        ['', 'zz', 'https://zzsecret.invalid/1'],
        ['Zzsecret Spaced', 'two words', 'https://zzsecret.invalid/2'],
        ['Zzsecret Nowhere', 'zn', 'zzsecret'],
        ['Invented Good', 'ig', good],
    ];
    await withLinks(entries, async () => {
        const line = 'quick links: skipped 3 invalid links';
        const before = kompasLogLines(line);
        await withOpenPopup(async (target) => {
            await searchFor(target, '!', linkId(good));
            const links = target.resultIds.filter((id) => id.startsWith('link:'));
            assert(links.join() === linkId(good), listed(target));
            target.setQuery('!i');
            await searchFor(target, '!ig', linkId(good));
        });
        await waitFor('a log line for the skipped links', () => kompasLogLines(line) > before);
        assert(kompasLogLines(line) === before + 1, 'the skipped links are logged more than once an opening');
        const lines = logLines('zzsecret') + logLines('Zzsecret');
        assert(lines === 0, `${lines} log lines hold a value of the setting`);
    });
}

// Section 10.7, with section 10.3: a launch that fails is logged by its domain and code only.
async function linkOpenFails() {
    assertInventedHandler();
    const original = Gio.AppInfo.launch_default_for_uri_finish;
    Gio.AppInfo.launch_default_for_uri_finish = () => {
        throw new Gio.IOErrorEnum({ code: Gio.IOErrorEnum.FAILED, message: `kompas-test invented link ${ESCAPED}` });
    };
    try {
        const line = 'quick links: cannot open the address (g-io-error-quark 0)';
        const before = kompasLogLines(line);
        await withOpenPopup(async (target) => {
            await searchFor(target, `!gh ${TEXT}`, SEARCH_ID);
            await enterOpens(target);
        });
        await waitFor('a log line for the failed launch', () => kompasLogLines(line) === before + 1);
        const lines = logLines(ESCAPED) + logLines('kompas-test invented link');
        assert(lines === 0, `${lines} log lines hold the error message`);
    } finally {
        Gio.AppInfo.launch_default_for_uri_finish = original;
    }
}

export const quickLinkChecks = [
    ['link-search-opens', linkSearchOpens],
    ['link-prefix-lists', linkPrefixLists],
    ['link-unknown-keyword', linkUnknownKeyword],
    ['link-ranks-after-app', linkRanksAfterApp],
    ['link-by-name-recorded', linkByNameRecorded],
    ['link-invalid-skipped', linkInvalidSkipped],
    ['link-open-fails', linkOpenFails],
];
