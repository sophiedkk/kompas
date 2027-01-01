// Checks for the file index (docs/architecture.md section 6.5), served by
// tests/shell/kompas-fake-index.js in a process of its own.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import { formatTimeSpan } from 'resource:///org/gnome/shell/misc/dateUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    FILES_PROVIDER,
    FILES_TERM,
    FILES_URI,
    providerResultId,
    testProviders,
    withProviderQuery,
} from './fake-providers.js';
import {
    KOMPAS_UUID,
    assert,
    childNamed,
    click,
    clipboardHolds,
    findActor,
    findActors,
    hoverUntil,
    kompas,
    kompasLogLines,
    listed,
    rowFor,
    selectResult,
    selectedRow,
    setClipboard,
    setFixtureState,
    tapKey,
    waitFor,
    withKeyboard,
    withPointer,
    withSetting,
    withoutOsd,
} from './helpers.js';

const INDEX_NAME = 'org.freedesktop.LocalSearch3';
const SCHEMA = 'org.freedesktop.Tracker3.Miner.Files';
const LIMIT_MS = 2000;
const SIGKILL = 9;
const SIGCONT = 18;
const SIGSTOP = 19;

const HOME = GLib.get_home_dir();
const fileUri = (...parts) => GLib.filename_to_uri(GLib.build_filenamev([HOME, 'kompas-index', ...parts]), null);
const NOTES_PATH = GLib.build_filenamev([HOME, 'kompas-index', 'Documents', 'Kompasindex Résumé Notes.txt']);
const NOTES_URI = fileUri('Documents', 'Kompasindex Résumé Notes.txt');
const OLD_URI = fileUri('Old kompasindex resume.txt');
const BYTES_URI = `${fileUri()}/kompasindex%FF.txt`;
const FOLDER_URI = fileUri('kompasindex folder');
const STAR_URI = fileUri('kompasstar*literal.txt');
const id = (uri) => providerResultId(FILES_PROVIDER, uri);
const fileIds = (target) => target.resultIds.filter((result) => result.startsWith(`provider:${FILES_PROVIDER}:`));
const isolated = (folder) => `\u2068${folder}\u2069`;

let server = null;

function hasOwner() {
    const reply = Gio.DBus.session.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner',
        new GLib.Variant('(s)', [INDEX_NAME]), null, Gio.DBusCallFlags.NONE, -1, null);
    return reply.deepUnpack()[0];
}

async function startIndex() {
    if (server !== null) return;
    const script = GLib.build_filenamev([GLib.get_user_data_dir(), 'kompas-fake-index.js']);
    server = Gio.Subprocess.new(['gjs', '-m', script], Gio.SubprocessFlags.NONE);
    await waitFor('the fake index to own its name', hasOwner, 15000);
}

async function killIndex() {
    server?.send_signal(SIGKILL);
    server = null;
    await waitFor('the fake index to leave the bus', () => !hasOwner());
}

// A new enable() makes a new, unconnected index client.
async function restartKompas() {
    await setFixtureState(KOMPAS_UUID, false);
    await setFixtureState(KOMPAS_UUID, true);
    assert(kompas().state === ExtensionState.ACTIVE, 'Kompas did not come back');
}

function withIndexedFolders(body) {
    const settings = new Gio.Settings({ schema_id: SCHEMA });
    return withSetting(settings, 'index-recursive-directories', new GLib.Variant('as', ['/invented']), body);
}

async function withIndex(body) {
    await startIndex();
    await withIndexedFolders(body);
}

async function fileIndexClass() {
    const { FileIndex } = await import(`${kompas().dir.get_uri()}/sources/file-index.js`);
    return FileIndex;
}

// Runs `body` with the promise of each search of the index, in the order they started.
async function withSearches(body) {
    const FileIndex = await fileIndexClass();
    const original = FileIndex.prototype.search;
    const searches = [];
    FileIndex.prototype.search = function (...args) {
        const search = original.apply(this, args);
        searches.push(search);
        return search;
    };
    try {
        await body(searches);
    } finally {
        FileIndex.prototype.search = original;
    }
}

function assertNoWords(...words) {
    for (const word of words) assert(kompasLogLines(word) === 0, `a Kompas log line holds ${word}`);
}

// Waits for a file of the index to be listed for `query` in a fresh opening.
async function searchIndex(query, uri, body = () => {}) {
    await withProviderQuery(query, async (target) => {
        await waitFor(`${uri} in the results of ${query}; got ${listed(target)}`, () => target.resultIds.includes(id(uri)));
        await body(target);
    });
}

// The Files provider answered for FILES_TERM, which only the invented provider finds.
async function assertProviderAnswers(target) {
    await waitFor('the Files provider to answer', () => target.resultIds.includes(id(FILES_URI)));
    assert(testProviders.files.calls.length > 0, 'the Files provider was not asked');
}

// Section 6.5: the harness reaches no real index: its settings are the invented ones, and no
// service file can start LocalSearch on the throwaway bus.
async function indexIsolated() {
    const settings = new Gio.Settings({ schema_id: SCHEMA });
    for (const key of ['index-recursive-directories', 'index-single-directories'])
        assert(settings.get_default_value(key).deepUnpack().length === 0, `${key} is not the invented default`);
    await killIndex();
    let started = null;
    try {
        Gio.DBus.session.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'StartServiceByName',
            new GLib.Variant('(su)', [INDEX_NAME, 0]), null, Gio.DBusCallFlags.NONE, 10000, null);
        started = 'started';
    } catch (error) {
        assert(error instanceof GLib.Error, `${error}`);
    }
    assert(started === null && !hasOwner(), 'the bus can start a real LocalSearch');
}

// Section 6.5, and section 5.2 for the heading: accents and several words match a name, the group keeps the Files
// provider's heading and replaces its results, and line 2 shortens in the middle.
async function indexMatches() {
    await withIndex(() =>
        searchIndex('resume kompasindex', NOTES_URI, async (target) => {
            // Neither name starts with "resume", so the newer one comes first.
            assert(fileIds(target).join() === [id(OLD_URI), id(NOTES_URI)].join(), `files listed: ${fileIds(target).join(', ')}`);
            assert(testProviders.files.calls.length === 0, `the Files provider got ${testProviders.files.calls.join(', ')}`);
            const headers = findActors('kompas-group-header').map((header) => childNamed(header, 'kompas-group-name')?.text);
            assert(headers.filter((name) => name === 'Kompas Files').length === 1, `headers: ${headers.join(', ')}`);
            const row = rowFor(target, id(NOTES_URI));
            const name = childNamed(row, 'kompas-row-name').text;
            assert(name === 'Kompasindex Résumé Notes.txt', `line 1 is ${name}`);
            const date = formatTimeSpan(GLib.DateTime.new_from_iso8601('2020-01-02T03:04:05Z', null));
            const line = childNamed(row, 'kompas-row-description');
            assert(line.text === `${isolated('~/kompas-index/Documents')} · ${date}`, `line 2 is ${line.text}`);
            assert(line.clutter_text.ellipsize === Pango.EllipsizeMode.MIDDLE, 'line 2 is not shortened in the middle');
        }),
    );
}

// Section 6.5: names that start with the first word come first, then the newest; a folder has
// the folder icon, and a time of 1970 shows no date.
async function indexOrderAndFolder() {
    await withIndex(() =>
        searchIndex('kompasindex', FOLDER_URI, async (target) => {
            const expected = [NOTES_URI, BYTES_URI, FOLDER_URI, OLD_URI].map(id);
            assert(fileIds(target).join() === expected.join(), `files listed: ${fileIds(target).join(', ')}`);
            const row = rowFor(target, id(FOLDER_URI));
            const icon = childNamed(row, 'kompas-row-icon').gicon;
            assert(icon.equal(Gio.content_type_get_icon('inode/directory')), `folder icon: ${icon.to_string()}`);
            const line = childNamed(row, 'kompas-row-description').text;
            assert(line === isolated('~/kompas-index'), `line 2 of the folder is ${line}`);
        }),
    );
}

// Section 6.5: a typed `*` is a character, not a wildcard.
async function indexStar() {
    await withIndex(() =>
        searchIndex('kompasstar*', STAR_URI, async (target) => {
            assert(fileIds(target).join() === id(STAR_URI), `files listed: ${fileIds(target).join(', ')}`);
        }),
    );
}

// Section 5.11: the index is asked for one row more than the card lists, so the Files heading
// shows "More", and a click on it opens the Files provider with the terms.
async function indexMore() {
    await withIndex(async () => {
        await searchIndex('kompascrowd', fileUri('kompascrowd 7.txt'), async (target) => {
            assert(fileIds(target).length === 5, `files listed: ${fileIds(target).join(', ')}`);
            const heading = findActors('kompas-group-header').find((actor) => childNamed(actor, 'kompas-group-name').text === 'Kompas Files');
            const more = childNamed(heading, 'kompas-group-more');
            assert(more.visible && more.text === 'More', `the heading reads ${more.text}`);
            await withPointer(async (pointer) => {
                await hoverUntil(pointer, heading, 'the heading to show hover', () => heading.has_style_pseudo_class('hover'));
                click(pointer);
                await waitFor('the click to close the popup', () => !target.isOpen);
            });
            await waitFor('LaunchSearch on the Files provider', () => testProviders.files.launched.length === 1);
            const [{ terms }] = testProviders.files.launched;
            assert(terms.join() === 'kompascrowd', `LaunchSearch got [${terms.join(', ')}]`);
        });
        // Four files fill no more than the card, so nothing stands under the name.
        await searchIndex('kompasindex', NOTES_URI, async () => {
            const shown = findActors('kompas-group-more').filter((label) => label.visible);
            assert(shown.length === 0, `a heading reads ${shown.map((label) => label.text).join(', ')}`);
        });
    });
}

async function actionsOf(target, keyboard, resultId) {
    await selectResult(keyboard, target, resultId);
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label').text);
}

// Section 6.5: a name that is not UTF-8 shows its parse name and offers no Copy Path, and the
// rest of its group stays.
async function indexNonUtf8() {
    await withIndex(() =>
        searchIndex('kompasindex', BYTES_URI, async (target) => {
            assert(fileIds(target).length === 4, `files listed: ${fileIds(target).join(', ')}`);
            const name = childNamed(rowFor(target, id(BYTES_URI)), 'kompas-row-name').text;
            assert(name === 'kompasindex%FF.txt', `line 1 is ${name}`);
            await withKeyboard(async (keyboard) => {
                const labels = await actionsOf(target, keyboard, id(BYTES_URI));
                assert(labels.join(', ') === 'Open, Show in Files, Show Preview, Search in Kompas Files', `actions: ${labels.join(', ')}`);
            });
        }),
    );
}

// Section 7.1: an index result has the Files actions: Copy Path copies its path, and Enter
// calls ActivateResult of the Files provider with its URI.
async function indexActions() {
    await withIndex(async () => {
        setClipboard('kompas-test placeholder');
        await searchIndex('resume kompasindex', NOTES_URI, async (target) => {
            await withKeyboard(async (keyboard) => {
                const labels = await actionsOf(target, keyboard, id(NOTES_URI));
                assert(labels.join(', ') === 'Open, Show in Files, Copy Path, Show Preview, Search in Kompas Files', `actions: ${labels.join(', ')}`);
                tapKey(keyboard, Clutter.KEY_Down);
                tapKey(keyboard, Clutter.KEY_Down);
                await waitFor('Copy Path to be selected', () =>
                    findActors('kompas-action-row')[2].has_style_pseudo_class('selected'));
                tapKey(keyboard, Clutter.KEY_Return);
            });
            await clipboardHolds(NOTES_PATH);
        });
        await searchIndex('resume kompasindex', NOTES_URI, async (target) => {
            await withKeyboard(async (keyboard) => {
                await selectResult(keyboard, target, id(NOTES_URI));
                tapKey(keyboard, Clutter.KEY_Return);
                await waitFor('ActivateResult on the Files provider', () =>
                    testProviders.files.activated.some((call) => call.id === NOTES_URI));
            });
            assert(selectedRow() >= 0, 'no row was selected');
        });
    });
}

// Section 6.5: with the Files provider off, the index is not asked.
async function indexProviderOff() {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.search-providers' });
    const disabled = new GLib.Variant('as', [...settings.get_strv('disabled'), FILES_PROVIDER]);
    await withIndex(() =>
        withSetting(settings, 'disabled', disabled, () =>
            withSearches((searches) =>
                withProviderQuery('kompasindex', async (target) => {
                    const label = findActor('kompas-no-results');
                    await waitFor('every provider to answer', () => label.visible);
                    assert(searches.length === 0, `the index got ${searches.length} searches`);
                    assert(fileIds(target).length === 0, `files listed: ${listed(target)}`);
                }),
            ),
        ),
    );
}

// Section 6.5: with no folder to index, the Files provider is asked.
async function indexNothingIndexed() {
    await startIndex();
    const before = kompasLogLines('file index:');
    await withProviderQuery(FILES_TERM, async (target) => {
        await assertProviderAnswers(target);
        const line = childNamed(rowFor(target, id(FILES_URI)), 'kompas-row-description');
        assert(line.clutter_text.ellipsize === Pango.EllipsizeMode.END, 'line 2 of a provider row is not shortened at the end');
    });
    assert(kompasLogLines('file index:') === before, 'an empty setting was logged as a failure');
}

// Section 6.5: without LocalSearch's settings schema, the Files provider is asked.
async function indexNoSchema() {
    const original = Gio.SettingsSchemaSource.prototype.lookup;
    await withIndex(async () => {
        Gio.SettingsSchemaSource.prototype.lookup = function (schema, recursive) {
            return schema === SCHEMA ? null : original.call(this, schema, recursive);
        };
        try {
            await withProviderQuery(FILES_TERM, assertProviderAnswers);
        } finally {
            Gio.SettingsSchemaSource.prototype.lookup = original;
        }
    });
}

// Section 6.5: without the Tsparql library, the Files provider is asked and the log names the
// error, not the words.
async function indexNoLibrary() {
    await restartKompas();
    const FileIndex = await fileIndexClass();
    const original = FileIndex.prototype.loadLibrary;
    const before = kompasLogLines('file index: Error');
    FileIndex.prototype.loadLibrary = () => Promise.reject(new Error('no typelib'));
    try {
        await withIndex(() => withProviderQuery(FILES_TERM, assertProviderAnswers));
    } finally {
        FileIndex.prototype.loadLibrary = original;
        await restartKompas();
    }
    assert(kompasLogLines('file index: Error') > before, 'the failure was not logged');
    assertNoWords(FILES_TERM, 'no typelib');
}

// Section 6.5: a connection that fails sends the search to the Files provider, and the next
// opening connects anew.
async function indexConnectFails() {
    await restartKompas();
    await killIndex();
    const before = kompasLogLines('file index:');
    await withIndexedFolders(async () => {
        await withProviderQuery(FILES_TERM, assertProviderAnswers);
        assert(kompasLogLines('file index:') === before + 1, 'the failed connection was not logged once');
        await startIndex();
        await searchIndex('kompasindex', NOTES_URI);
    });
    assertNoWords(FILES_TERM, 'kompasindex');
}

// Section 6.5: after a failed query the Files provider answers until the popup closes.
async function indexQueryFails() {
    await withIndex(async () => {
        await searchIndex('kompasindex', NOTES_URI);
        const before = kompasLogLines('file index: g-');
        await killIndex();
        await withProviderQuery(FILES_TERM, async (target) => {
            await assertProviderAnswers(target);
            assert(kompasLogLines('file index: g-') === before + 1, 'the failed query was not logged with its domain');
            await startIndex();
            await withSearches(async (searches) => {
                testProviders.files.calls.length = 0;
                target.setQuery(`${FILES_TERM} more`);
                await waitFor('the Files provider to get the next query', () => testProviders.files.calls.length > 0);
                assert(searches.length === 0, 'the index was asked again in the same opening');
            });
        });
        await searchIndex('kompasindex', NOTES_URI);
    });
    assertNoWords(FILES_TERM, 'kompasindex', '/kompas-index/');
}

// Section 6.5: a row that can't be read sends the search to the Files provider and closes the
// cursor, and disable() closes the connection. The library is a stand-in, because the fake index
// has no way to fail between two rows.
async function indexRowFails() {
    await restartKompas();
    const FileIndex = await fileIndexClass();
    const original = FileIndex.prototype.loadLibrary;
    const before = kompasLogLines('file index: g-io-error-quark');
    const closed = { cursor: 0, connection: 0 };
    const cursor = {
        next_async: (_cancellable, done) => done(cursor, null),
        next_finish() {
            throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.FAILED, 'invented row words');
        },
        close: () => closed.cursor++,
    };
    const statement = { bind_string() {}, execute_async: (_cancellable, done) => done(statement, null), execute_finish: () => cursor };
    const connection = { query_statement: () => statement, close: () => closed.connection++ };
    const SparqlConnection = {
        bus_new_async: (_name, _path, _bus, _cancellable, done) => done(null, null),
        bus_new_finish: () => connection,
    };
    FileIndex.prototype.loadLibrary = () => Promise.resolve({ SparqlConnection });
    try {
        await withIndex(() => withProviderQuery(FILES_TERM, assertProviderAnswers));
        assert(kompasLogLines('file index: g-io-error-quark') === before + 1, 'the failed row was not logged once');
        assert(closed.cursor === 1, `the cursor was closed ${closed.cursor} times`);
        assert(closed.connection === 0, 'the connection was closed before disable()');
    } finally {
        FileIndex.prototype.loadLibrary = original;
        await restartKompas();
    }
    assert(closed.connection === 1, `disable() closed the connection ${closed.connection} times`);
    assertNoWords(FILES_TERM, 'invented row words');
}

// Section 6.5: with no complete answer after 2 seconds, the Files provider is asked.
async function indexTimeLimit() {
    await withIndex(async () => {
        await searchIndex('kompasindex', NOTES_URI);
        const before = kompasLogLines('file index: timed out');
        server.send_signal(SIGSTOP);
        try {
            const start = GLib.get_monotonic_time();
            await withProviderQuery(FILES_TERM, async (target) => {
                await assertProviderAnswers(target);
                const waited = (GLib.get_monotonic_time() - start) / 1000;
                assert(waited >= LIMIT_MS, `the fallback came after ${waited} ms`);
            });
        } finally {
            server.send_signal(SIGCONT);
        }
        assert(kompasLogLines('file index: timed out') === before + 1, 'the time limit was not logged');
    });
    assertNoWords(FILES_TERM);
}

// Section 6.5: a query that the next one cancels is no failure.
async function indexSuperseded() {
    await withIndex(async () => {
        await searchIndex('kompasindex', NOTES_URI);
        const before = kompasLogLines('file index:');
        await withSearches((searches) =>
            withProviderQuery('', async (target) => {
                server.send_signal(SIGSTOP);
                try {
                    target.setQuery('kompasindex');
                    await waitFor('the first search', () => searches.length === 1);
                    target.setQuery('resume kompasindex');
                    await waitFor('the second search', () => searches.length === 2);
                } finally {
                    server.send_signal(SIGCONT);
                }
                assert((await searches[0]) === null, 'the cancelled search gave results');
                await waitFor(`the second results; got ${listed(target)}`, () => target.resultIds.includes(id(NOTES_URI)));
                // Pick history may reorder the two after an earlier check opened one.
                assert(fileIds(target).sort().join() === [id(NOTES_URI), id(OLD_URI)].sort().join(), `files listed: ${fileIds(target).join(', ')}`);
                assert(testProviders.files.calls.length === 0, 'a cancelled query went to the Files provider');
            }),
        );
        assert(kompasLogLines('file index:') === before, 'a cancelled query was logged');
    });
}

// Section 6.5: closing the popup cancels a pending search, which changes nothing afterwards.
async function indexClosePending() {
    await withIndex(async () => {
        await searchIndex('kompasindex', NOTES_URI);
        const before = kompasLogLines('file index:');
        await withSearches(async (searches) => {
            server.send_signal(SIGSTOP);
            try {
                await withProviderQuery('kompasindex', async () => {
                    await waitFor('the search', () => searches.length === 1);
                });
                assert((await searches[0]) === null, 'the closed search gave results');
                assert(testProviders.files.calls.length === 0, 'a closed search went to the Files provider');
            } finally {
                server.send_signal(SIGCONT);
            }
        });
        assert(kompasLogLines('file index:') === before, 'closing was logged as a failure');
        await searchIndex('kompasindex', NOTES_URI);
    });
}

// Section 6.5, with section 4.2: disable() cancels a pending connection, and after enable() the index
// answers again.
async function indexDisablePending() {
    await restartKompas();
    await withIndex(async () => {
        const before = kompasLogLines('file index:');
        await withSearches(async (searches) => {
            server.send_signal(SIGSTOP);
            try {
                kompas().stateObj.popup.open();
                kompas().stateObj.popup.setQuery('kompasindex');
                await waitFor('the search', () => searches.length === 1);
                await setFixtureState(KOMPAS_UUID, false);
                let settled;
                searches[0].then((result) => {
                    settled = result;
                });
                await waitFor('the pending search to end', () => settled !== undefined);
                assert(settled === null, 'the disabled search gave results');
            } finally {
                server.send_signal(SIGCONT);
                await setFixtureState(KOMPAS_UUID, true);
            }
        });
        assert(Main.modalActorFocusStack.length === 0, 'a modal grab is left');
        assert(kompasLogLines('file index:') === before, 'disable was logged as a failure');
        await searchIndex('kompasindex', NOTES_URI);
    });
}

export const fileIndexChecks = [
    ['index-isolated', indexIsolated],
    ['index-matches', indexMatches],
    ['index-order-and-folder', indexOrderAndFolder],
    ['index-star', indexStar],
    ['index-non-utf8', indexNonUtf8],
    ['index-actions', indexActions],
    ['index-more', indexMore],
    ['index-provider-off', indexProviderOff],
    ['index-nothing-indexed', indexNothingIndexed],
    ['index-no-schema', indexNoSchema],
    ['index-no-library', indexNoLibrary],
    ['index-connect-fails', indexConnectFails],
    ['index-query-fails', indexQueryFails],
    ['index-row-fails', indexRowFails],
    ['index-time-limit', indexTimeLimit],
    ['index-superseded', indexSuperseded],
    ['index-close-pending', indexClosePending],
    ['index-disable-pending', indexDisablePending],
];
