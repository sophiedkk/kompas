// Snippet rows (docs/architecture.md section 10.9). Every name and text here is invented.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { calculator } from './fake-calculator.js';
import { PROVIDER_TERM, testProviders } from './fake-providers.js';
import {
    APP_ID,
    WEB_ID,
    assert,
    childNamed,
    clipboardHolds,
    findActor,
    findActors,
    kompas,
    kompasLogLines,
    listed,
    logLines,
    popup,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    setClipboard,
    settings,
    tapKey,
    waitFor,
    waitForLayout,
    withEmptyState,
    withKeyboard,
    withOpenPopup,
    historyEntries,
    actionLabels,
    rowText,
    waitOut,
} from './helpers.js';
import { headingNamed } from './layout-helpers.js';
import { PASTE_ENTRY_APP, PASTE_ENTRY_FILE, arrives, clearPasteEntryFile, enterPastes, withPasteTarget } from './paste-helpers.js';
import { withPrefsWindow } from './prefs-helpers.js';
import { linkId, withLinks } from './quick-link-helpers.js';
import { snippetId, withSnippets } from './snippet-helpers.js';
import { focusWindow } from './window-helpers.js';

const LIMIT_BYTES = 64 * 1024;
const COMMAND_ID = 'command:dark-style';
const MARK = 'zzsnip';
const MULTI_LINE = `\n  Invented ${MARK} address\nLantern Row 4\n\t9999 ZZ\n`;

function snippetIds(target) {
    return target.resultIds.filter((id) => id.startsWith('snippet:'));
}

function recorded(id, prefix) {
    try {
        return historyEntries().some((entry) => entry.id === id && entry.prefix === prefix);
    } catch {
        return false;
    }
}

// Section 10.9: part of a name lists the snippet with the start of its text, and
// its actions are Paste, Copy, Set Alias, Set Hotkey and Show Preview.
async function snippetByName() {
    const id = snippetId('by-name');
    await withSnippets([['by-name', 'Zyxw Invented Sign-off', `\n \n  Kind ${MARK} regards,\nA. Invented`]], () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'ed sign', id);
            assert(rowText(target, id, 'kompas-row-name') === 'Zyxw Invented Sign-off', 'the row has another name');
            assert(childNamed(rowFor(target, id), 'kompas-row-badge') === null, 'the row repeats its heading in a badge');
            const line = rowText(target, id, 'kompas-row-description');
            assert(line === `Kind ${MARK} regards,`, `line 2 is ${line}`);
            await withKeyboard(async (keyboard) => {
                await selectResult(keyboard, target, id);
                tapKey(keyboard, Clutter.KEY_Tab);
                await waitFor('the action list', () => actionLabels().length > 0);
                assert(actionLabels().join(', ') === 'Paste, Copy, Set Alias…, Set Hotkey…, Show Preview', actionLabels().join(', '));
            });
        }),
    );
}

// Section 10.9: `;` lists every snippet first, `;` with text those whose name matches, none
// twice, and the web search row stays last.
async function snippetPrefixLists() {
    const entries = [
        ['p-1', 'Zulu greeting', 'one'],
        ['p-2', 'Address', 'two'],
        ['p-3', 'Greeting', 'three'],
    ];
    await withSnippets(entries, () =>
        withOpenPopup(async (target) => {
            const [zulu, address, greeting] = ['p-1', 'p-2', 'p-3'].map(snippetId);
            await searchFor(target, ';', zulu);
            const all = [zulu, address, greeting].join();
            assert(target.resultIds.slice(0, 3).join() === all && snippetIds(target).length === 3, listed(target));
            assert(target.resultIds.at(-1) === WEB_ID && selectedRow() === 0, `row ${selectedRow()}; ${listed(target)}`);

            target.setQuery('; greet');
            await waitFor('the narrowed list', () => snippetIds(target).join() === [greeting, zulu].join());
            assert(target.resultIds[0] === greeting && selectedRow() === 0, listed(target));

            target.setQuery(';zzq');
            await waitFor('only the web row', () => target.resultIds.join() === WEB_ID);
            assert(selectedRow() === -1, `row ${selectedRow()} is selected`);
        }),
    );
}

// Section 10.9: `;` lists the first 50 snippets and the heading counts the rest. Words behind it
// find one beyond those 50, and the count goes.
async function snippetPrefixLimit() {
    const entries = Array.from({ length: 53 }, (_, index) => [`m-${index}`, index === 52 ? 'Zulu last' : `Invented ${index}`, 'x']);
    await withSnippets(entries, () =>
        withOpenPopup(async (target) => {
            await searchFor(target, ';', snippetId('m-0'));
            const first = entries.slice(0, 50).map(([id]) => snippetId(id));
            assert(snippetIds(target).join() === first.join(), `${snippetIds(target).length} snippets`);
            const heading = headingNamed('Snippets');
            assert(childNamed(heading, 'kompas-group-more').text === '3 more', 'the heading has no count');
            assert(heading.accessible_name === 'Snippets, 3 more', `the heading is "${heading.accessible_name}"`);
            assert(!(heading instanceof St.Button), 'the heading is a button');

            target.setQuery(';zulu');
            await waitFor('the last snippet', () => snippetIds(target).join() === snippetId('m-52'));
            assert(!childNamed(headingNamed('Snippets'), 'kompas-group-more').visible, 'the count stays');
        }),
    );
}

// Section 10.9: a query behind `;` reaches no search provider, Calculator or file index.
async function snippetPrefixAsksNobody() {
    const { FileIndex } = await import(`${kompas().dir.get_uri()}/sources/file-index.js`);
    const original = FileIndex.prototype.search;
    let indexed = 0;
    FileIndex.prototype.search = function (...args) {
        indexed += 1;
        return original.apply(this, args);
    };
    const asked = () => [testProviders.fast, testProviders.slow, testProviders.files].reduce((sum, provider) => sum + provider.calls.length, 0) + calculator.asked.length;
    try {
        await withSnippets([['n-1', 'Invented probe', 'x']], () =>
            withOpenPopup(async (target) => {
                const before = asked();
                for (const query of [`;${PROVIDER_TERM}`, ';2+2', ';invented probe']) {
                    target.setQuery(query);
                    await waitOut(400);
                    assert(!target.searching, `the popup still searches for ${query}`);
                }
                assert(asked() === before, `${asked() - before} provider calls for a query behind ;`);
                assert(indexed === 0, `the file index was asked ${indexed} times`);
                // The counters count: the same words without `;` reach both.
                target.setQuery(PROVIDER_TERM);
                await waitFor('the providers and the index to be asked', () => asked() > before && indexed > 0);
                testProviders.slow.release();
            }),
        );
    } finally {
        FileIndex.prototype.search = original;
        testProviders.slow.release();
    }
}

// Section 10.9: on a tie a snippet ranks after apps, commands and quick links.
async function snippetRanksLast() {
    const address = 'https://aardvark.invalid/';
    await withSnippets(
        [
            ['r-1', 'Kompas Test Aaa', 'x'],
            ['r-2', 'Spark Steps', 'x'],
        ],
        () =>
            withLinks([
                ['Kompas Test Aardvark', '', address],
                ['Spark Stones', '', 'https://stones.invalid/'],
            ], () =>
                withOpenPopup(async (target) => {
                    const order = async (query, ids) => {
                        target.setQuery(query);
                        await waitFor(`${query} to list ${ids.join()}`, () => ids.every((id) => target.resultIds.includes(id)));
                        const at = ids.map((id) => target.resultIds.indexOf(id));
                        assert(at.every((index, number) => number === 0 || at[number - 1] < index), `${query} lists ${listed(target)}`);
                    };
                    await order('mpas test a', [APP_ID, linkId(address), snippetId('r-1')]);
                    await order('rk st', [COMMAND_ID, linkId('https://stones.invalid/'), snippetId('r-2')]);
                }),
            ),
    );
}

// Section 10.9: Copy puts the text on the clipboard as written; the pick is recorded, and the
// snippet shows in the recent list, also under a new name.
async function snippetCopyRecorded() {
    const id = snippetId('c-1');
    setClipboard('kompas-test placeholder');
    await withSnippets([['c-1', 'Qwv Invented note', MULTI_LINE]], () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'qwv', id);
            await withKeyboard(async (keyboard) => {
                tapKey(keyboard, Clutter.KEY_Tab);
                await waitFor('the action list', () => actionLabels().length > 0);
                tapKey(keyboard, Clutter.KEY_Down);
                await waitFor('Copy to be selected', () => findActors('kompas-action-row')[1].has_style_pseudo_class('selected'));
                tapKey(keyboard, Clutter.KEY_Return);
                await waitFor('Copy to close the popup', () => !target.isOpen);
            });
        }),
    );
    await clipboardHolds(MULTI_LINE);
    await waitFor('the pick to be saved', () => recorded(id, 'qwv'));
    await withSnippets([['c-1', 'Qwv Renamed note', MULTI_LINE]], () =>
        withEmptyState('recent', () =>
            withOpenPopup(async (target) => {
                await searchFor(target, '', id);
                const name = rowText(target, id, 'kompas-row-name');
                assert(name === 'Qwv Renamed note', `the recent row reads ${name}`);
            }),
        ),
    );
    assert(logLines(MARK) === 0, 'a log line holds the text');
}

// Section 10.9: Enter pastes the text into the window you were in, line breaks included, and
// records the pick.
async function snippetPaste() {
    const id = snippetId('v-1');
    const text = `Invented ${MARK} address\nLantern Row 4\n\t9999 ZZ\n`;
    clearPasteEntryFile();
    await withSnippets([['v-1', 'Vqx Invented address', text]], () =>
        withPasteTarget(PASTE_ENTRY_APP, async (window) => {
            const open = async (body) => {
                await focusWindow(window);
                await withOpenPopup(async (target) => {
                    await searchFor(target, 'vqx', id);
                    assert(target.resultIds[0] === id && selectedRow() === 0, listed(target));
                    await body(target);
                });
            };
            await enterPastes(window, () => arrives(PASTE_ENTRY_FILE, '', text), open);
        }),
    );
    await waitFor('the pick to be saved', () => recorded(id, 'vqx'));
    assert(logLines(MARK) === 0, 'a log line holds the text');
}

// Section 10.9: the shell skips a snippet that breaks a rule and logs a count, never a value.
async function snippetInvalidSkipped() {
    const entries = [
        ['', 'Zzsecret without id', 'zzsecret'],
        ['s-2', '', 'zzsecret'],
        ['s-3', 'Zzsecret\ntwo lines', 'zzsecret'],
        ['s-4', 'Zzsecret empty', ''],
        ['s-5', 'Zzsecret long', 'z'.repeat(LIMIT_BYTES + 1)],
        ['s-6', 'Invented Good', 'fine'],
        ['s-6', 'Zzsecret same id', 'zzsecret'],
    ];
    await withSnippets(entries, async () => {
        const line = 'snippets: skipped 6 invalid snippets';
        const before = kompasLogLines(line);
        await withOpenPopup(async (target) => {
            await searchFor(target, ';', snippetId('s-6'));
            assert(snippetIds(target).join() === snippetId('s-6'), listed(target));
            await searchFor(target, ';inv', snippetId('s-6'));
        });
        await waitFor('a log line for the skipped snippets', () => kompasLogLines(line) > before);
        assert(kompasLogLines(line) === before + 1, 'the skipped snippets are logged more than once an opening');
        const lines = logLines('zzsecret') + logLines('Zzsecret') + logLines('zzzzzzzz');
        assert(lines === 0, `${lines} log lines hold a value of the setting`);
    });
}

// Section 10.10, "Resolving an id": a snippet resolves with the popup closed, from the setting
// as it is then; an unknown or broken one does not.
async function snippetResolvesClosed() {
    const { SnippetSource } = await import(`${kompas().dir.get_uri()}/sources/snippets.js`);
    assert(!popup().isOpen, 'the popup is open');
    const source = new SnippetSource(settings());
    const id = snippetId('z-1');
    await withSnippets(
        [
            ['z-1', 'Invented closed', 'first text'],
            ['z-2', '', 'broken'],
        ],
        async () => {
            assert(source.resolve(snippetId('z-9')) === null, 'an unknown id resolved');
            assert(source.resolve(snippetId('z-2')) === null, 'a broken snippet resolved');
            const item = source.resolve(id)?.item;
            assert(item?.name === 'Invented closed' && item.kind === 'snippet', 'the snippet did not resolve');
            const pasted = [];
            item.activate('paste', { pasteBack: (text) => pasted.push(text) });
            assert(pasted.join() === 'first text', `paste gave ${pasted.join()}`);
            item.activate('copy', { pasteBack: () => {} });
            await clipboardHolds('first text');
            settings().set_value('snippets', new GLib.Variant('a(sss)', [['z-1', 'Invented closed', 'second text']]));
            assert(source.resolve(id)?.item.previewText === 'second text', 'resolve kept the old text');
        },
    );
}

function paneDetails() {
    return childNamed(findActor('kompas-preview'), 'kompas-preview-details');
}

async function openPane(target, keyboard, id) {
    await selectResult(keyboard, target, id);
    tapKey(keyboard, Clutter.KEY_F9);
    await waitFor('the pane to open', () => findActor('kompas-preview').visible);
}

// Section 10.9: the pane shows the first 12 lines, cleaned line by line and wrapped, not cut
// in the middle; the next result gets its second line back.
async function snippetPreview() {
    const id = snippetId('w-1');
    const lines = Array.from({ length: 20 }, (_item, number) => `invented line ${number + 1}`);
    lines[1] = 'tab\there \u202Eturned';
    const expected = ['invented line 1', 'tab here turned', ...lines.slice(2, 12)].join('\n');
    await withSnippets([['w-1', 'Wvu Invented list', lines.join('\n')]], () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'wvu', id);
            await withKeyboard(async (keyboard) => {
                await openPane(target, keyboard, id);
                const label = paneDetails();
                assert(label.text === expected, `the pane shows ${JSON.stringify(label.text)}`);
                const text = label.clutter_text;
                assert(text.line_wrap && text.ellipsize === Pango.EllipsizeMode.END, 'the lines do not wrap with an end ellipsis');
                await searchFor(target, 'Kompas Test', APP_ID);
                await waitFor('the app in the pane', () => label.text !== expected);
                assert(!text.line_wrap && text.ellipsize === Pango.EllipsizeMode.MIDDLE, 'the other details keep the text layout');
                assert(!label.has_style_class_name('kompas-preview-snippet'), 'the other details keep the text style');
            });
        }),
    );
}

// Section 10.9: a 64 KiB text is cut for the row and the pane, which wraps it within its height.
async function snippetLargeText() {
    const id = snippetId('l-1');
    const small = snippetId('l-2');
    const text = 'invented words '.repeat(Math.floor(LIMIT_BYTES / 15)).padEnd(LIMIT_BYTES, 'x');
    await withSnippets(
        [
            ['l-1', 'Utsr large one', text],
            ['l-2', 'Utsr small one', 'short'],
        ],
        () =>
            withOpenPopup(async (target) => {
                await searchFor(target, 'utsr', id);
                await waitForLayout(target, [id, small]);
                const line = rowText(target, id, 'kompas-row-description');
                assert(line.length === 200, `line 2 holds ${line.length} characters`);
                const heights = [rowFor(target, id).height, rowFor(target, small).height];
                assert(heights[0] === heights[1], `the rows are ${heights.join(' and ')} px high`);
                await withKeyboard(async (keyboard) => {
                    await openPane(target, keyboard, id);
                    const label = paneDetails();
                    assert(label.text.length === 2000, `the pane holds ${label.text.length} characters`);
                    await waitFor('the text to be laid out', () => label.has_allocation());
                    const limit = label.get_theme_node().get_max_height();
                    const count = label.clutter_text.get_layout().get_line_count();
                    assert(limit > 0 && label.height <= limit + 1, `the text is ${label.height} px high, over ${limit}`);
                    assert(count > 6, `the long line shows as ${count} lines`);
                });
            }),
    );
}

// Section 10.9: the preferences window loads with valid, broken and large snippets.
async function snippetPreferences() {
    const entries = [
        ['q-1', 'Invented & <plain>', MULTI_LINE],
        ['', '', ''],
        ['q-1', 'Invented large', 'x'.repeat(LIMIT_BYTES + 1)],
    ];
    await withSnippets(entries, () =>
        withPrefsWindow(() => {
            assert(logLines(MARK) === 0, 'a log line holds the text');
        }),
    );
}

export const snippetChecks = [
    ['snippet-by-name', snippetByName],
    ['snippet-prefix-lists', snippetPrefixLists],
    ['snippet-prefix-limit', snippetPrefixLimit],
    ['snippet-prefix-asks-nobody', snippetPrefixAsksNobody],
    ['snippet-ranks-last', snippetRanksLast],
    ['snippet-copy-recorded', snippetCopyRecorded],
    ['snippet-paste', snippetPaste],
    ['snippet-invalid-skipped', snippetInvalidSkipped],
    ['snippet-resolves-closed', snippetResolvesClosed],
    ['snippet-preview', snippetPreview],
    ['snippet-large-text', snippetLargeText],
    ['snippet-preferences', snippetPreferences],
];
