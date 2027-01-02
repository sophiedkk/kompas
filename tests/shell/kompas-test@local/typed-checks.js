// A typed address or path (docs/architecture.md section 10.16). Addresses open with the web
// check's invented handler; the harness gives files and folders an invented handler too, so no
// check starts a real app. Every name and address here is invented.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';

import { fileManager, resetTestProviders } from './fake-providers.js';
import {
    APP_ID,
    CLIENT_LIMIT_MS,
    KOMPAS_UUID,
    WEB_ID,
    assert,
    childNamed,
    clipboardHolds,
    findActor,
    findActors,
    historyEntries,
    idle,
    kompas,
    kompasLogLines,
    listed,
    logLines,
    rowFor,
    searchFor,
    selectedRow,
    setClipboard,
    setFixtureState,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withOsd,
} from './helpers.js';
import { assertInventedHandler, forgetOpened, opened } from './web-checks.js';

const ADDRESS_ID = 'typed-address';
const PATH_ID = 'typed-path';
const HANDLER_ID = 'kompas-file-handler.desktop';
const HOST = 'kompas-invented.org';
const FOLDER = '~/kompas-typed';
const ROOT = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-typed']);
const FILE_OPENED = GLib.build_filenamev([GLib.get_home_dir(), 'kompas-file-opened']);
const inRoot = (name) => GLib.build_filenamev([ROOT, name]);
// Random bytes have no type with a default app.
const FILES = {
    'note.txt': 'invented words\n',
    'kompas-fail.txt': 'invented words\n',
    'run.sh': '#!/bin/sh\nexit 0\n',
    'kompas-fail.sh': '#!/bin/sh\nexit 0\n',
    'blob': new Uint8Array([0, 1, 2, 3, 255, 254, 0, 7]),
};

function makeFiles() {
    GLib.mkdir_with_parents(ROOT, 0o700);
    for (const [name, contents] of Object.entries(FILES)) GLib.file_set_contents(inRoot(name), contents);
}

function removeFiles() {
    for (const name of Object.keys(FILES)) Gio.File.new_for_path(inRoot(name)).delete(null);
    Gio.File.new_for_path(ROOT).delete(null);
}

async function withFiles(body) {
    makeFiles();
    resetTestProviders();
    try {
        await body();
    } finally {
        resetTestProviders();
        removeFiles();
    }
}

// Never run a file action unless this holds: another default would be a real app.
function assertFileHandler() {
    for (const type of ['inode/directory', 'text/plain', 'application/x-shellscript']) {
        const id = Gio.AppInfo.get_default_for_type(type, false)?.get_id();
        assert(id === HANDLER_ID, `the default app for ${type} is ${id}, not ${HANDLER_ID}`);
    }
}

// The paths the file handler got, and forgets them.
function filesOpened() {
    if (!GLib.file_test(FILE_OPENED, GLib.FileTest.EXISTS)) return [];
    const [, bytes] = GLib.file_get_contents(FILE_OPENED);
    return new TextDecoder()
        .decode(bytes)
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => (line.startsWith('file://') ? GLib.filename_from_uri(line)[0] : line));
}

function forgetFiles() {
    if (GLib.file_test(FILE_OPENED, GLib.FileTest.EXISTS)) Gio.File.new_for_path(FILE_OPENED).delete(null);
}

async function fileOpenedOnce(expected) {
    await waitFor('the file handler to get a path', () => filesOpened().length > 0);
    const got = filesOpened();
    forgetFiles();
    assert(got.length === 1 && got[0] === expected, `the file handler got [${got.join(', ')}], not ${expected}`);
}

const nameOf = (target, id) => childNamed(rowFor(target, id), 'kompas-row-name').text;

async function typedRow(target, query, id) {
    await searchFor(target, query, id);
    return nameOf(target, id);
}

// Lists `query` and checks that no typed row shows once the web row does.
async function assertNoTypedRow(target, query) {
    await searchFor(target, query, WEB_ID);
    await idle();
    const typed = target.resultIds.filter((id) => id === ADDRESS_ID || id === PATH_ID);
    assert(typed.length === 0, `${JSON.stringify(query)} lists ${listed(target)}`);
}

// Runs the action `label` of the typed row, from its action list.
async function runTypedAction(target, query, id, expectedLabels, label) {
    await searchFor(target, query, id);
    await withKeyboard(async (keyboard) => {
        for (let step = 0; step < target.resultIds.indexOf(id); step++) tapKey(keyboard, Clutter.KEY_Down);
        await waitFor(`${id} to be selected`, () => selectedRow() === target.resultIds.indexOf(id));
        tapKey(keyboard, Clutter.KEY_Tab);
        const labels = () =>
            findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label')?.text);
        await waitFor(`the actions of ${id}`, () => labels().length > 0);
        assert(labels().join(', ') === expectedLabels, `the action list shows [${labels().join(', ')}]`);
        const index = labels().indexOf(label);
        for (let step = 0; step < index; step++) tapKey(keyboard, Clutter.KEY_Down);
        const selected = () =>
            findActors('kompas-action-row').findIndex((row) => row.has_style_pseudo_class('selected'));
        await waitFor(`${label} to be selected`, () => selected() === index);
        tapKey(keyboard, Clutter.KEY_Return);
        await waitFor(`${label} to close the popup`, () => !target.isOpen);
    });
}

async function enterOn(target, query, id) {
    await searchFor(target, query, id);
    await withKeyboard(async (keyboard) => {
        await waitFor(`${id} to be selected`, () => selectedRow() === target.resultIds.indexOf(id));
        tapKey(keyboard, Clutter.KEY_Return);
        await waitFor('Enter to close the popup', () => !target.isOpen);
    });
}

// Section 10.16: a host is offered in the Web card above the web search, and Kompas selects it
// when nothing stands above it.
async function typedHostOffered() {
    await withOpenPopup(async (target) => {
        const name = await typedRow(target, `  Kompas-Invented.ORG/Path `, ADDRESS_ID);
        assert(name === `https://${HOST}/Path`, `the row reads ${name}`);
        assert(target.resultIds.join() === `${ADDRESS_ID},${WEB_ID}`, listed(target));
        assert(selectedRow() === 0, `row ${selectedRow()} is selected`);
        const card = findActor('kompas-results-list').get_last_child();
        assert(card.contains(rowFor(target, ADDRESS_ID)) && card.contains(rowFor(target, WEB_ID)), 'the two rows are not in one card');
        assert(childNamed(card, 'kompas-group-name')?.text === 'Web', 'the card is not headed Web');
        assert(!findActor('kompas-no-results').visible, 'No results shows beside the address');
    });
}

// Section 10.16: a public suffix with a dot is a site of its own, and one without is a word.
async function typedPublicSuffix() {
    await withOpenPopup(async (target) => {
        const name = await typedRow(target, 'gov.uk', ADDRESS_ID);
        assert(name === 'https://gov.uk', `the row reads ${name}`);
        for (const text of ['uk', 'uk.']) await assertNoTypedRow(target, text);
    });
}

// Section 10.16: an ending that files have too waits for Down.
async function typedFileEndingWaits() {
    await withOpenPopup(async (target) => {
        await searchFor(target, 'kompas-invented.md', ADDRESS_ID);
        assert(selectedRow() === -1, `row ${selectedRow()} is selected; ${listed(target)}`);
        assert(!findActor('kompas-no-results').visible, 'No results shows beside the address');
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select the address', () => selectedRow() === 0);
        });
    });
}

// Section 10.16: Enter opens the address with https, and neither the pick history nor the log
// gets the text.
async function typedAddressOpens() {
    assertInventedHandler();
    forgetOpened();
    await withOpenPopup(async (target) => {
        await enterOn(target, `${HOST}/secret-words`, ADDRESS_ID);
    });
    await waitFor('the invented handler to get an address', () => opened().length > 0);
    const got = opened();
    forgetOpened();
    assert(got.length === 1 && got[0] === `https://${HOST}/secret-words`, `the handler got [${got.join(', ')}]`);
    // A later pick saves the file with every pick made before it.
    const count = () => historyEntries().find((entry) => entry.id === APP_ID && entry.prefix === 'kompas test')?.count ?? 0;
    const before = count();
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas Test', APP_ID);
        rowFor(target, APP_ID).emit('clicked', 1);
    });
    await waitFor('the later pick to be saved', () => count() > before);
    const recorded = historyEntries().filter((entry) => entry.id === ADDRESS_ID || entry.prefix.includes(HOST));
    assert(recorded.length === 0, `the history holds ${recorded.length} typed entries`);
    assert(logLines('secret-words') === 0, 'a log line holds the typed address');
}

// Section 10.16: an address with a scheme stands first, above everything, and opens as typed.
async function typedSchemeFirst() {
    assertInventedHandler();
    forgetOpened();
    const address = `http://[::1]:8080/kompas`;
    await withOpenPopup(async (target) => {
        await searchFor(target, address, ADDRESS_ID);
        assert(target.resultIds[0] === ADDRESS_ID && selectedRow() === 0, listed(target));
        const first = findActor('kompas-results-list').get_first_child();
        assert(first.contains(rowFor(target, ADDRESS_ID)) && childNamed(first, 'kompas-group-name') === null, 'the address is not in a card without a heading');
        await enterOn(target, address, ADDRESS_ID);
    });
    await waitFor('the invented handler to get an address', () => opened().length > 0);
    const got = opened();
    forgetOpened();
    assert(got.join() === address, `the handler got [${got.join(', ')}]`);
}

// Section 10.16: no other scheme and no address in disguise gives a row, and a host with another
// letter shows in its ASCII form.
async function typedRefusals() {
    await withOpenPopup(async (target) => {
        for (const text of [
            'javascript:alert(1)',
            'data:text/html,kompas',
            'file:///etc/hostname',
            'ssh://kompas-invented.org',
            'https:/kompas-invented.org',
            'kompas-invented.org@evil-invented.org',
            'http://kompas%2dinvented.org',
            'https://kompas-invented.org/a\u202eb',
            'kompas invented.org',
        ])
            await assertNoTypedRow(target, text);
        // A Cyrillic а in place of the Latin letter.
        const name = await typedRow(target, 'https://kompаs-invented.org', ADDRESS_ID);
        assert(/^https:\/\/xn--[a-z0-9-]+\.org$/.test(name), `the row reads ${name}`);
    });
}

// Section 10.16: Copy puts the address on the clipboard.
async function typedAddressCopies() {
    setClipboard('kompas-test placeholder');
    await withOpenPopup(async (target) => {
        await runTypedAction(target, HOST, ADDRESS_ID, 'Open, Copy', 'Copy');
    });
    await clipboardHolds(`https://${HOST}`);
}

// Section 10.16, with section 5.10: a matching app keeps the first place from a name that only
// looks like an address.
async function typedAppKeepsFirst() {
    const id = 'kompas-typed-app.desktop';
    const file = GLib.build_filenamev([GLib.get_user_data_dir(), 'applications', id]);
    GLib.file_set_contents(file, '[Desktop Entry]\nType=Application\nName=kompas-invented.sh\nExec=true\n');
    try {
        await withOpenPopup(async (target) => {
            await waitFor('the invented app to be listed', () => {
                target.setQuery('');
                target.setQuery('kompas-invented.sh');
                return target.resultIds.includes(id);
            }, CLIENT_LIMIT_MS);
            assert(target.resultIds[0] === id && selectedRow() === 0, listed(target));
            assert(target.resultIds.indexOf(ADDRESS_ID) > 0, listed(target));
        });
    } finally {
        Gio.File.new_for_path(file).delete(null);
    }
}

// Section 10.16: a folder opens, and its row has the typed path as its name and a folder icon.
async function typedFolderOpens() {
    assertFileHandler();
    forgetFiles();
    await withFiles(async () => {
        await withOpenPopup(async (target) => {
            const name = await typedRow(target, FOLDER, PATH_ID);
            assert(name === FOLDER, `the row reads ${name}`);
            assert(target.resultIds[0] === PATH_ID && selectedRow() === 0, listed(target));
            const icons = childNamed(rowFor(target, PATH_ID), 'kompas-row-icon').gicon.get_names();
            assert(icons.includes('folder'), `the icons are ${icons.join(', ')}`);
            await enterOn(target, FOLDER, PATH_ID);
        });
        await fileOpenedOnce(ROOT);
    });
}

// Section 10.16: a document opens with its app, and its actions show it in Files and copy its path.
async function typedFileActions() {
    assertFileHandler();
    forgetFiles();
    const labels = 'Open, Show in Files, Copy Path';
    await withFiles(async () => {
        await withOpenPopup(async (target) => {
            await enterOn(target, inRoot('note.txt'), PATH_ID);
        });
        await fileOpenedOnce(inRoot('note.txt'));
        await withOpenPopup(async (target) => {
            await runTypedAction(target, `${FOLDER}/note.txt`, PATH_ID, labels, 'Show in Files');
        });
        await waitFor('ShowItems on the file manager', () => fileManager.shown.length > 0);
        const uri = Gio.File.new_for_path(inRoot('note.txt')).get_uri();
        assert(fileManager.shown[0].uris.join() === uri, `ShowItems got [${fileManager.shown[0].uris.join()}]`);
        setClipboard('kompas-test placeholder');
        await withOpenPopup(async (target) => {
            await runTypedAction(target, `${FOLDER}/note.txt`, PATH_ID, labels, 'Copy Path');
        });
        await clipboardHolds(inRoot('note.txt'));
        assert(logLines('note.txt') === 0, 'a log line holds the path');
    });
}

// Section 10.16: Enter shows a program, and a file without a default app, in Files; Open stands
// second.
async function typedProgramShown() {
    assertFileHandler();
    forgetFiles();
    await withFiles(async () => {
        for (const name of ['run.sh', 'blob']) {
            fileManager.shown.length = 0;
            await withOpenPopup(async (target) => {
                await enterOn(target, `${FOLDER}/${name}`, PATH_ID);
            });
            await waitFor('ShowItems on the file manager', () => fileManager.shown.length > 0);
            const uri = Gio.File.new_for_path(inRoot(name)).get_uri();
            assert(fileManager.shown[0].uris.join() === uri, `ShowItems got [${fileManager.shown[0].uris.join()}]`);
        }
        await withOpenPopup(async (target) => {
            await runTypedAction(target, `${FOLDER}/run.sh`, PATH_ID, 'Show in Files, Open, Copy Path', 'Open');
        });
        await fileOpenedOnce(inRoot('run.sh'));
    });
}

// Section 10.16: when Show in Files fails, a document opens, and of a program only the folder.
async function typedShowFails() {
    assertFileHandler();
    forgetFiles();
    await withFiles(async () => {
        const before = kompasLogLines('typed path: Show in Files failed');
        await withOpenPopup(async (target) => {
            await enterOn(target, `${FOLDER}/kompas-fail.sh`, PATH_ID);
        });
        await fileOpenedOnce(ROOT);
        await withOpenPopup(async (target) => {
            await runTypedAction(target, `${FOLDER}/kompas-fail.txt`, PATH_ID, 'Open, Show in Files, Copy Path', 'Show in Files');
        });
        await fileOpenedOnce(inRoot('kompas-fail.txt'));
        assert(kompasLogLines('typed path: Show in Files failed') === before + 2, 'the failures were not logged');
        assert(kompasLogLines('kompas-fail') === 0, 'a Kompas log line holds the path');
    });
}

// Section 10.16: a path that does not exist gives no row.
async function typedMissingPath() {
    await withOpenPopup(async (target) => {
        for (const text of [`${FOLDER}/kompas-missing`, '/kompas-missing', `/${'x'.repeat(4000)}`])
            await assertNoTypedRow(target, text);
    });
}

// Section 10.16: an opening that fails shows an OSD and logs the error's code, without the text.
async function typedOpenFails() {
    assertInventedHandler();
    const original = Gio.AppInfo.launch_default_for_uri_finish;
    Gio.AppInfo.launch_default_for_uri_finish = () => {
        throw new Gio.IOErrorEnum({ code: Gio.IOErrorEnum.FAILED, message: 'kompas-test invented secret-words' });
    };
    const line = 'typed address: cannot open the address (g-io-error-quark 0)';
    const before = kompasLogLines(line);
    try {
        await withOsd('Could not open', 'web-browser-symbolic', async () => {
            await withOpenPopup(async (target) => {
                await enterOn(target, `${HOST}/secret-words`, ADDRESS_ID);
            });
        });
        assert(kompasLogLines(line) === before + 1, 'the failure was not logged');
        assert(logLines('secret-words') === 0, 'a log line holds the typed address');
    } finally {
        Gio.AppInfo.launch_default_for_uri_finish = original;
        forgetOpened();
    }
}

// Section 10.16: the list of types holds what the installed MIME database makes of the names
// of programs, packages and disk images, and every alias of a listed type.
async function typedProgramTypes() {
    const { PROGRAM_TYPES } = await import(`${kompas().dir.get_uri()}/lib/program-types.js`);
    const names = [
        'exe', 'dll', 'msi', 'lnk', 'bat', 'ps1', 'vbs', 'jar', 'class', 'jnlp', 'sh', 'py', 'pl', 'desktop',
        'deb', 'rpm', 'flatpak', 'flatpakref', 'flatpakrepo', 'snap', 'xpi', 'apk', 'appimage', 'iso', 'img',
        'qcow2', 'vmdk', 'dmg',
    ];
    const missing = names.filter((ending) => !PROGRAM_TYPES.has(Gio.content_type_guess(`a.${ending}`, null)[0]));
    assert(missing.length === 0, `not listed: ${missing.join(', ')}`);
    const [, bytes] = GLib.file_get_contents('/usr/share/mime/aliases');
    const aliases = new TextDecoder()
        .decode(bytes)
        .split('\n')
        .map((line) => line.split(' '))
        .filter(([alias, type]) => PROGRAM_TYPES.has(type) && !PROGRAM_TYPES.has(alias));
    assert(aliases.length === 0, `aliases not listed: ${aliases.map(([alias]) => alias).join(', ')}`);
}

async function typedSystemClass() {
    const { TypedSystem } = await import(`${kompas().dir.get_uri()}/typed-system.js`);
    return TypedSystem;
}

async function restartKompas() {
    await setFixtureState(KOMPAS_UUID, false);
    await setFixtureState(KOMPAS_UUID, true);
    assert(kompas().state === ExtensionState.ACTIVE, 'Kompas did not come back');
}

// Section 10.16: a check that hangs blocks nothing, at most two run, the newest text waits, and
// disable() cancels them.
async function typedCheckHangs() {
    const TypedSystem = await typedSystemClass();
    const original = TypedSystem.prototype.check;
    const held = [];
    TypedSystem.prototype.check = function (path, cancellable) {
        if (!path.startsWith('/kompas-hang')) return original.call(this, path, cancellable);
        return new Promise((resolve) => held.push({ path, cancellable, resolve }));
    };
    const paths = () => held.map((call) => call.path).join();
    try {
        await withFiles(async () => {
            await withOpenPopup(async (target) => {
                target.setQuery('/kompas-hang-1');
                // One that hangs does not stop the next path.
                await searchFor(target, `${FOLDER}/note.txt`, PATH_ID);
                target.setQuery('/kompas-hang-2');
                target.setQuery('/kompas-hang-3');
                target.setQuery('/kompas-hang-4');
                await searchFor(target, 'Kompas Test', APP_ID);
                assert(paths() === '/kompas-hang-1,/kompas-hang-2', `the checks are ${paths()}`);
                target.setQuery('/kompas-hang-5');
                held[0].resolve(null);
                await waitFor('the waiting check to start', () => held.length === 3);
                assert(held[2].path === '/kompas-hang-5', `the checks are ${paths()}`);
                // The answer for an older text is dropped.
                target.setQuery('/kompas-missing');
                held[1].resolve({ uri: 'file:///kompas-hang-2', folder: true, contentType: 'inode/directory', hasDefaultApp: true, icon: Gio.ThemedIcon.new('folder') });
                await idle();
                assert(!target.resultIds.includes(PATH_ID), listed(target));
            });
        });
        await setFixtureState(KOMPAS_UUID, false);
        assert(held[2].cancellable.is_cancelled(), 'disable() left a check running uncancelled');
    } finally {
        TypedSystem.prototype.check = original;
        for (const call of held) call.resolve(null);
        await restartKompas();
    }
}

// Section 10.16: without libsoup a bare host gives no row, and the rest still works.
async function typedWithoutSoup() {
    const TypedSystem = await typedSystemClass();
    const original = TypedSystem.prototype.load;
    const line = 'typed address: Soup did not load (Error)';
    const before = kompasLogLines(line);
    TypedSystem.prototype.load = () => Promise.reject(new Error('no typelib'));
    try {
        await restartKompas();
        await withOpenPopup(async (target) => {
            await assertNoTypedRow(target, HOST);
            await searchFor(target, `https://${HOST}`, ADDRESS_ID);
            await searchFor(target, 'localhost', ADDRESS_ID);
        });
        assert(kompasLogLines(line) === before + 1, 'the failure was not logged');
    } finally {
        TypedSystem.prototype.load = original;
        await restartKompas();
    }
}

export const typedChecks = [
    ['typed-host-offered', typedHostOffered],
    ['typed-public-suffix', typedPublicSuffix],
    ['typed-file-ending-waits', typedFileEndingWaits],
    ['typed-address-opens', typedAddressOpens],
    ['typed-scheme-first', typedSchemeFirst],
    ['typed-refusals', typedRefusals],
    ['typed-address-copies', typedAddressCopies],
    ['typed-app-keeps-first', typedAppKeepsFirst],
    ['typed-folder-opens', typedFolderOpens],
    ['typed-file-actions', typedFileActions],
    ['typed-program-shown', typedProgramShown],
    ['typed-show-fails', typedShowFails],
    ['typed-missing-path', typedMissingPath],
    ['typed-open-fails', typedOpenFails],
    ['typed-check-hangs', typedCheckHangs],
    ['typed-without-soup', typedWithoutSoup],
    ['typed-program-types', typedProgramTypes],
];
