// The clipboard view of docs/architecture.md section 10.12. Every text and image here is
// invented, and only the clipboard of the headless shell is used.

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    APP_ID,
    HISTORY_PATH,
    accessibleParts,
    assert,
    childNamed,
    click,
    clipboardHolds,
    findActor,
    findActors,
    focusWindow,
    kompas,
    kompasActors,
    kompasLogLines,
    listed,
    logLines,
    moveToCentre,
    popup,
    pressShortcut,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    sendKey,
    setColorScheme,
    setHighContrast,
    settings,
    tapKey,
    waitFor,
    withCopiedMessage,
    withKeyboard,
    withOpenPopup,
    withoutOsd,
    withOsd,
    withPointer,
    withSetting,
} from './helpers.js';
import {
    MARK,
    copy,
    copyContent,
    items,
    keeper,
    kept,
    png,
    settled,
    withHistory,
} from './clipboard-checks.js';
import { testProviders } from './fake-providers.js';
import { J, pressHotkey, withHotkeys } from './hotkey-checks.js';
import {
    PASTE_ENTRY_APP,
    PASTE_ENTRY_FILE,
    PASTE_TERMINAL_APP,
    arrives,
    clearPasteEntryFile,
    enterPastes,
    withPasteTarget,
} from './paste-checks.js';
import { saveScreenshot, setAnimations } from './screenshot-checks.js';
import { withSnippets } from './snippet-checks.js';

const HISTORY_ID = 'command:clipboard-history';
const HINT = 'Search clipboard history';
const EMPTY = 'Clipboard history is empty';
const TERMINAL_LINE = 'paste back: a terminal takes no image';
const THUMBNAIL_FAILED = 'clipboard view: the thumbnail of clip:';
const PANE_FAILED = 'the thumbnail failed';
const SAVE_FAILED = 'clipboard view: saving a snippet failed';

function picture(width, height, colour = 0x3584e4ff) {
    const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, width, height);
    pixbuf.fill(colour);
    const [, bytes] = pixbuf.save_to_bufferv('png', [], []);
    return bytes;
}

async function copyImage(width, height, colour) {
    await copyContent('image/png', picture(width, height, colour));
}

function entry() {
    return findActor('kompas-entry');
}

function status() {
    const label = findActor('kompas-no-results');
    return label.visible ? label.text : null;
}

function names() {
    return findActors('kompas-row').map((row) => childNamed(row, 'kompas-row-name').text);
}

function inView() {
    return entry().hint_text === HINT;
}

// Runs the command from the normal search, so the popup is in the view.
async function enterView(keyboard, target) {
    await searchFor(target, 'clipboard hist', HISTORY_ID);
    await selectResult(keyboard, target, HISTORY_ID);
    tapKey(keyboard, Clutter.KEY_Return);
    await waitFor('the clipboard view', () => inView() && entry().get_text() === '');
    assert(target.isOpen, 'the popup closed');
}

export async function withView(body) {
    await withOpenPopup(async (target) => {
        await withKeyboard(async (keyboard) => {
            await enterView(keyboard, target);
            await body(target, keyboard);
        });
    });
}

// Every text an actor on the stage shows or holds for a screen reader.
function stageTexts() {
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

function historyFile() {
    if (!GLib.file_test(HISTORY_PATH, GLib.FileTest.EXISTS)) return '';
    const [, bytes] = GLib.file_get_contents(HISTORY_PATH);
    return new TextDecoder().decode(bytes);
}

function assertNothingLeft(what) {
    const held = stageTexts().filter((text) => text.includes(MARK));
    assert(held.length === 0, `${what}: ${held.length} texts on the stage hold an item`);
    assert(findActors('kompas-row-image').length === 0, `${what}: a thumbnail is left`);
    assert(findActors('kompas-preview-image').length === 0, `${what}: the pane's picture is left`);
    assert(!historyFile().includes(MARK), `${what}: history.json holds an item`);
}

function rowImage(target, id) {
    return childNamed(rowFor(target, id), 'kompas-row-image');
}

function waitForImage(target, id) {
    return waitFor(`the thumbnail of ${id}`, () => rowImage(target, id) !== null && rowImage(target, id).has_allocation());
}

// Holds the callback of every decode of a picture until release() runs them.
async function withHeldDecodes(body) {
    const proto = GdkPixbuf.Pixbuf;
    const original = proto.new_from_stream_at_scale_async;
    const held = [];
    let started = 0;
    proto.new_from_stream_at_scale_async = (stream, width, height, keep, cancellable, callback) => {
        started += 1;
        original.call(proto, stream, width, height, keep, cancellable, (...args) => held.push(() => callback(...args)));
    };
    const release = () => {
        for (const run of held.splice(0)) run();
    };
    try {
        await body({ held, release, started: () => started });
    } finally {
        proto.new_from_stream_at_scale_async = original;
        release();
    }
}

function waitOut(milliseconds) {
    const end = GLib.get_monotonic_time() + milliseconds * 1000;
    return waitFor(`${milliseconds} ms to pass`, () => GLib.get_monotonic_time() > end, milliseconds + 2000);
}

// Section 10.12: Enter on Clipboard History keeps the popup open, empties the entry and changes
// its hint and name; the rows stand newest first under "Clipboard", and nothing records a pick.
async function clipboardViewOpens() {
    await withHistory(async () => {
        await copy(`\n  ${MARK} first line\nsecond line`);
        await copyImage(400, 200);
        await copy(`${MARK} newest`);
        await withView(async (target) => {
            const text = entry().clutter_text;
            assert(text.accessible_name === HINT, `the entry is named ${text.accessible_name}`);
            assert(target.resultIds.join() === items().map((item) => item.id).join(), listed(target));
            assert(names().join('|') === `${MARK} newest|Image, 400 × 200|${MARK} first line`, names().join('|'));
            assert(findActors('kompas-row').length === 3 && findActors('kompas-group-header').length === 0, 'the view has a heading');
            assert(findActors('kompas-card').length === 1, `${findActors('kompas-card').length} cards`);
            const id = items()[1].id;
            const row = rowFor(target, id);
            const parts = accessibleParts(row);
            assert(parts.labelActor === 'Image, 400 × 200' && parts.describedBy === 'Just now', JSON.stringify(parts));
            await waitForImage(target, id);
            const image = rowImage(target, id);
            const slot = childNamed(row, 'kompas-row-icon');
            assert(image.width > image.height && image.width <= slot.width, `a thumbnail of ${image.width} × ${image.height} in ${slot.width}`);
            assert(selectedRow() === 0, `row ${selectedRow()} is selected`);
            assert(status() === null, `the status reads ${status()}`);
        });
        await waitOut(300);
        assert(!historyFile().includes(HISTORY_ID), 'opening the view was recorded');
        await withOpenPopup(async () => {
            assert(!inView() && entry().clutter_text.accessible_name !== HINT, 'the view outlived closing');
        });
    });
}

// Section 10.12: a picture smaller than its slot is not enlarged.
async function clipboardViewSmallImage() {
    await withHistory(async () => {
        await copyImage(6, 4);
        await withView(async (target) => {
            const id = items()[0].id;
            await waitForImage(target, id);
            const image = rowImage(target, id);
            assert(image.width === 6 && image.height === 4, `${image.width} × ${image.height}`);
        });
    });
}

// Section 10.12: typing keeps the texts with every word, folded, and images for "image"; more
// than a row of icons lists; without a match the view says "No results".
async function clipboardViewSearch() {
    await withHistory(async () => {
        await copy(`${MARK} Café by the harbour`);
        await copyImage(8, 8);
        await copy(`${MARK} lighthouse note`);
        for (let extra = 1; extra <= 5; extra++) await copy(`${MARK} extra ${extra}`);
        await withView(async (target) => {
                assert(target.resultIds.length === 8, listed(target));
                target.setQuery('HARBOUR cafe');
                assert(names().join() === `${MARK} Café by the harbour`, names().join());
                assert(childNamed(rowFor(target, target.resultIds[0]), 'kompas-row-name').clutter_text.use_markup === false, 'two words bold nothing');
                target.setQuery('light');
                assert(childNamed(rowFor(target, target.resultIds[0]), 'kompas-row-name').clutter_text.use_markup, 'the match is not bold');
                target.setQuery('image');
                assert(names().join() === 'Image, 8 × 8', names().join());
                target.setQuery(`${MARK} nowhere`);
                assert(target.resultIds.length === 0 && status() === 'No results', `${listed(target)}, ${status()}`);
        });
    });
}

// Section 10.12: an empty history says so, and so does a search in it.
async function clipboardViewEmpty() {
    await withHistory(async () => {
        await withView(async (target) => {
            assert(target.resultIds.length === 0 && status() === EMPTY, `${listed(target)}, ${status()}`);
            target.setQuery(MARK);
            assert(status() === EMPTY, `the status reads ${status()}`);
        });
        await withOpenPopup(async (target) => {
            target.setQuery(`${MARK} nowhere`);
            await waitFor('the normal search to settle', () => !target.searching);
            assert(status() !== EMPTY, 'the normal view says the history is empty');
        });
    });
}

// Section 10.12: what you type in the view reaches no provider, the web row, an alias or the
// pick history.
async function clipboardViewPrivate() {
    await withHistory(async () => {
        await copy(`${MARK} kompasprob`);
        const aliases = new GLib.Variant('a(sss)', [['zzalias', APP_ID, 'Invented']]);
        await withSetting(settings(), 'aliases', aliases, () =>
            withView(async (target) => {
                const calls = () => [testProviders.fast, testProviders.slow].map((state) => state.calls.length).join();
                const [before, file] = [calls(), historyFile()];
                for (const query of ['kompasprob', 'zzalias', 'Kompas', '2+2', 'wifi']) {
                    target.setQuery(query);
                    assert(target.resultIds.every((id) => id.startsWith('clip:')), `${query}: ${listed(target)}`);
                }
                await waitOut(600);
                assert(!target.searching && calls() === before, 'a provider was asked');
                assert(historyFile() === file, 'the pick history changed');
            }),
        );
    });
}

// Section 10.12: Escape, with text or an open pane, goes back to the empty normal search; in
// the action list it first goes back to the rows.
async function clipboardViewEscape() {
    await withHistory(async () => {
        await copy(`${MARK} for escape`);
        await withView(async (target, keyboard) => {
            tapKey(keyboard, Clutter.KEY_Tab);
            await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('the rows', () => findActors('kompas-action-row').length === 0);
            assert(inView(), 'Escape in the action list left the view');
            target.setQuery(MARK);
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('the normal search', () => !inView());
            assert(target.isOpen && entry().get_text() === '', `the entry holds ${entry().get_text().length} characters`);
            assert(target.resultIds.every((id) => !id.startsWith('clip:')), listed(target));
            assertNothingLeft('after Escape');

            await enterView(keyboard, target);
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('the pane', () => findActor('kompas-preview').visible);
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('the normal search', () => !inView());
            assert(target.isOpen, 'Escape closed the popup');
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('the popup to close', () => !target.isOpen);
        });
    });
}

// Section 10.12: the Backspace that empties the entry keeps the view while it repeats, and a new
// press in the empty entry leaves.
async function clipboardViewBackspace() {
    await withHistory(async () => {
        await copy(`${MARK} for backspace`);
        await withView(async (target, keyboard) => {
            target.setQuery('zzzz');
            // One press deletes one letter, so only its repeats empty the entry and follow on.
            sendKey(keyboard, Clutter.KEY_BackSpace, Clutter.KeyState.PRESSED);
            await waitFor('Backspace to repeat until the entry is empty', () => entry().get_text() === '');
            await waitOut(300);
            sendKey(keyboard, Clutter.KEY_BackSpace, Clutter.KeyState.RELEASED);
            assert(inView(), 'a repeated Backspace left the view');
            tapKey(keyboard, Clutter.KEY_BackSpace);
            await waitFor('the normal search', () => !inView());
            assert(target.isOpen, 'the popup closed');
        });
    });
}

// Section 10.12: a hotkey of the command opens the popup in the view, and the toggle shortcut
// closes it back to the normal view.
async function clipboardViewHotkey() {
    await withHistory(async () => {
        await copy(`${MARK} for a hotkey view`);
        await withHotkeys([[1, HISTORY_ID, 'Invented command', J]], () =>
            withKeyboard(async (keyboard) => {
                pressHotkey(keyboard, J);
                await waitFor('the popup in the view', () => popup().isOpen && inView());
                assert(names().join() === `${MARK} for a hotkey view`, names().join());
                pressShortcut(keyboard);
                await waitFor('the popup to close', () => !popup().isOpen);
                assert(!inView(), 'closing kept the view');
            }),
        );
        assertNothingLeft('after the hotkey');
    });
}

function actionLabels() {
    return findActors('kompas-action-label').map((label) => label.text);
}

async function showActions(keyboard, target, id) {
    await selectResult(keyboard, target, id);
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
}

async function runActionRow(keyboard, label) {
    const at = actionLabels().indexOf(label);
    assert(at !== -1, `no ${label} in ${actionLabels().join()}`);
    for (let step = 0; step < at; step++) tapKey(keyboard, Clutter.KEY_Down);
    await waitFor(`${label} to be selected`, () => findActors('kompas-action-row')[at].has_style_pseudo_class('selected'));
    tapKey(keyboard, Clutter.KEY_Return);
}

// Section 10.12: the actions of a text, of one too long for a snippet and of an image, without
// Set Alias or Set Hotkey.
async function clipboardViewActions() {
    await withHistory(async () => {
        await copy(`${MARK} long ${'x'.repeat(64 * 1024)}`);
        await copyImage(8, 8);
        await copy(`${MARK} short`);
        const [short, image, long] = items().map((item) => item.id);
        await withView(async (target, keyboard) => {
            for (const [id, wanted] of [
                [short, 'Paste,Copy,Save as Snippet,Remove,Show Preview'],
                [image, 'Paste,Copy,Remove,Show Preview'],
                [long, 'Paste,Copy,Remove,Show Preview'],
            ]) {
                await showActions(keyboard, target, id);
                assert(actionLabels().join() === wanted, `${id}: ${actionLabels().join()}`);
                tapKey(keyboard, Clutter.KEY_Escape);
                await waitFor('the rows', () => findActors('kompas-action-row').length === 0);
            }
        });
    });
}

// Section 10.12: Copy puts a text or an image on the clipboard, closes the popup, moves the
// item to the top and records neither a pick nor the copy.
async function clipboardViewCopy() {
    await withHistory(async () => {
        await copy(`${MARK} to copy`);
        await copyImage(8, 8);
        await copy(`${MARK} top`);
        const [, image, text] = items().map((item) => item.id);
        for (const id of [text, image]) {
            await withView(async (target, keyboard) => {
                await showActions(keyboard, target, id);
                await runActionRow(keyboard, 'Copy');
                await waitFor('the popup to close', () => !target.isOpen);
            });
            if (id === text) await clipboardHolds(`${MARK} to copy`);
            assert(items()[0].id === id && items().length === 3, `after ${id}: ${kept()}`);
            assertNothingLeft('after Copy');
        }
        const types = global.display.get_selection().get_mimetypes(1);
        assert(types.includes('image/png'), `the clipboard offers ${types.join()}`);
        assert(!historyFile().includes('clip:'), 'a pick of an item was recorded');
    });
}

// Section 10.12: Remove drops the item and stays in the view, on the row that took its place,
// by key and by a click.
async function clipboardViewRemove() {
    await withHistory(async () => {
        for (const name of ['third', 'second', 'first']) await copy(`${MARK} ${name}`);
        await withView(async (target, keyboard) => {
            await showActions(keyboard, target, items()[1].id);
            await runActionRow(keyboard, 'Remove');
            await waitFor('the item to go', () => items().length === 2);
            assert(inView() && target.isOpen, 'the view closed');
            assert(names().join() === `${MARK} first,${MARK} third` && selectedRow() === 1, `${names().join()}, row ${selectedRow()}`);
            await showActions(keyboard, target, items()[0].id);
            await withPointer(async (pointer) => {
                const row = findActors('kompas-action-row')[actionLabels().indexOf('Remove')];
                await moveToCentre(pointer, row);
                click(pointer);
                await waitFor('the second item to go', () => items().length === 1);
            });
            assert(inView() && names().join() === `${MARK} third`, names().join());
            assert(!stageTexts().some((text) => text.includes(`${MARK} first`)), 'the removed text is left');
            await showActions(keyboard, target, items()[0].id);
            await runActionRow(keyboard, 'Remove');
            await waitFor('the empty history', () => status() === EMPTY);
        });
    });
}

function snippets() {
    return settings().get_value('snippets').deepUnpack();
}

// Section 10.12: Save as Snippet adds the text under its first line, says so in an OSD and
// keeps the text out of the log and history.json.
async function clipboardViewSave() {
    await withSnippets([], () =>
        withHistory(async () => {
            await copy(`\n${MARK} heading\nmore of it`);
            await withOsd('Saved as snippet, in plain text', 'text-x-generic-symbolic', () =>
                withView(async (target, keyboard) => {
                    await showActions(keyboard, target, items()[0].id);
                    await runActionRow(keyboard, 'Save as Snippet');
                    await waitFor('the popup to close', () => !target.isOpen);
                }),
            );
            const [[id, name, text], ...others] = snippets();
            assert(others.length === 0 && id !== '' && name === `${MARK} heading`, `${snippets().length} snippets`);
            assert(text === `\n${MARK} heading\nmore of it`, 'the snippet holds another text');
            assert(items().length === 1, `saving added ${kept()}`);
            assertNothingLeft('after Save as Snippet');
        }),
    );
}

// Section 10.12: a snippet that cannot be written says so and logs it without the text.
async function clipboardViewSaveFails() {
    const { saveSnippet } = await import(`${kompas().dir.get_uri()}/sources/clipboard.js`);
    const refusing = { get_value: (key) => settings().get_value(key), set_value: () => false };
    const before = kompasLogLines(SAVE_FAILED);
    await withOsd('Could not save the snippet', 'text-x-generic-symbolic', async () => {
        saveSnippet(refusing, `${MARK} not saved`);
    });
    await waitFor('a log line for the failed save', () => kompasLogLines(SAVE_FAILED) === before + 1);
    assert(logLines(MARK) === 0, 'a log line holds the text');
}

// Opens the popup over the focused window straight in the view, without a second keyboard:
// enterPastes() brings the one that presses Enter.
function overWindowInView(body) {
    return withOpenPopup(async (target) => {
        kompas().stateObj.openClipboard();
        await body(target);
    });
}

// Section 10.12: Enter pastes a text into the window you came from, and so does a click.
async function clipboardViewPastes() {
    await withHistory(async () => {
        await copy(`${MARK} pasted`);
        await copy('zzother');
        clearPasteEntryFile();
        await withPasteTarget(PASTE_ENTRY_APP, async (window) => {
            await focusWindow(window);
            await withoutOsd(() =>
                enterPastes(window, () => arrives(PASTE_ENTRY_FILE, '', `${MARK} pasted`), (press) =>
                    overWindowInView(async (target) => {
                        target.setQuery(MARK);
                        await press(target);
                    }),
                ),
            );
            assert(items()[0].text === `${MARK} pasted` && items().length === 2, `kept ${kept()}`);
        });
        // A new window, because the focused entry selects what it holds and a paste replaces it.
        clearPasteEntryFile();
        await withPasteTarget(PASTE_ENTRY_APP, async (window) => {
            await focusWindow(window);
            await enterPastes(window, () => arrives(PASTE_ENTRY_FILE, '', `${MARK} pasted`), () =>
                overWindowInView(async (target) => {
                    await withPointer(async (pointer) => {
                        await moveToCentre(pointer, rowFor(target, items()[0].id));
                        click(pointer);
                        await waitFor('the click to close the popup', () => !target.isOpen);
                    });
                }),
            );
        });
        assert(!historyFile().includes('clip:'), 'a paste was recorded');
        assertNothingLeft('after pasting');
    });
}

// Section 10.12: an image is pasted like a text, but a terminal only gets it on the clipboard,
// with the fallback message.
async function clipboardViewImagePaste() {
    await withHistory(async () => {
        await copyImage(8, 8);
        const paste = async (window, message) => {
            await copy('zzother');
            await focusWindow(window);
            await message(() =>
                enterPastes(window, async () => {}, (press) =>
                    overWindowInView(async (target) => {
                        target.setQuery('image');
                        await press(target);
                    }),
                ),
            );
            const types = global.display.get_selection().get_mimetypes(1);
            assert(types.includes('image/png'), `the clipboard offers ${types.join()}`);
        };
        const before = kompasLogLines(TERMINAL_LINE);
        await withPasteTarget(PASTE_ENTRY_APP, (window) => paste(window, withoutOsd));
        assert(kompasLogLines(TERMINAL_LINE) === before, 'an entry was taken for a terminal');
        await withPasteTarget(PASTE_TERMINAL_APP, (window) => paste(window, (body) => withCopiedMessage('zzother', body)));
        await waitFor('a log line for the image and the terminal', () => kompasLogLines(TERMINAL_LINE) === before + 1);
    });
}

async function openAll(keyboard, target) {
    await enterView(keyboard, target);
    target.setQuery(MARK);
    tapKey(keyboard, Clutter.KEY_F9);
    await waitFor('the pane to show the item', () => childNamed(findActor('kompas-preview'), 'kompas-preview-name').text.includes(MARK));
}

// Section 10.12: closing from the view, with rows, the pane or the action list, leaves no actor
// with an item's text, and the closed popup holds nothing typed.
async function clipboardViewCloses() {
    await withHistory(async () => {
        await copy(`${MARK} held only while open`);
        for (const actions of [false, true]) {
            await withOpenPopup((target) =>
                withKeyboard(async (keyboard) => {
                    await openAll(keyboard, target);
                    if (actions) {
                        tapKey(keyboard, Clutter.KEY_Tab);
                        await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
                    }
                    target.close();
                    assertNothingLeft(actions ? 'after closing the action list' : 'after closing');
                    assert(findActors('kompas-row').length === 0 && entry().get_text() === '', 'rows or text are left');
                    assert(target.resultIds.length === 0, listed(target));
                }),
            );
        }
    });
}

// Section 10.12: Clear and turning the setting off empty the open view at once, from the rows,
// the pane and the action list.
async function clipboardViewCleared() {
    const clears = [
        ['clearing', () => keeper().clear()],
        ['turning the setting off', () => settings().set_boolean('clipboard-history', false)],
    ];
    for (const [what, clear] of clears) {
        for (const actions of [false, true]) {
            await withHistory(async () => {
                await copy(`${MARK} about to go`);
                await copyImage(300, 100);
                await withOpenPopup((target) =>
                    withKeyboard(async (keyboard) => {
                        await enterView(keyboard, target);
                        await waitForImage(target, items()[0].id);
                        tapKey(keyboard, Clutter.KEY_F9);
                        await waitFor('the picture in the pane', () => childNamed(findActor('kompas-preview'), 'kompas-preview-image') !== null);
                        await selectResult(keyboard, target, items()[1].id);
                        if (actions) {
                            tapKey(keyboard, Clutter.KEY_Tab);
                            await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
                        }
                        clear();
                        assertNothingLeft(`${what}, action list ${actions}`);
                        assert(target.isOpen && findActors('kompas-row').length === 0 && findActors('kompas-action-row').length === 0, 'rows are left');
                        assert(status() === EMPTY, `the status reads ${status()}`);
                    }),
                );
            });
        }
    }
}

// The rows of which any part shows in the list.
function rowsOnScreen() {
    const [view, rows] = [findActor('kompas-results'), findActors('kompas-row')];
    const span = (actor) => {
        const extents = actor.get_transformed_extents();
        return [extents.get_y(), extents.get_y() + extents.get_height()];
    };
    const [top, bottom] = span(view);
    return rows.map(span).filter(([y1, y2]) => y1 < bottom && y2 > top).length;
}

// Section 10.12: thumbnails decode one at a time and only for the rows on screen, and a decode
// under way when the view closes, or the history is cleared, shows nothing.
async function clipboardViewDecodes() {
    await withHistory(async () => {
        for (let number = 0; number < 16; number++) await copyImage(40 + number, 20);
        await withSetting(settings(), 'list-rows', new GLib.Variant('u', 4), async () => {
            await withHeldDecodes(async ({ held, release, started }) => {
                await withView(async (target) => {
                    for (let count = 1; count <= 3; count++) {
                        await waitFor(`decode ${count}`, () => held.length === 1);
                        await waitOut(100);
                        assert(started() === count, `${started()} decodes started, not ${count}`);
                        release();
                        await waitForImage(target, items()[count - 1].id);
                    }
                    await waitOut(200);
                    const onScreen = rowsOnScreen();
                    assert(onScreen > 3 && onScreen < 16, `${onScreen} rows are on screen`);
                    assert(started() <= onScreen, `${started()} decodes for ${onScreen} rows on screen`);
                    // Scrolling to the last row decodes what comes on screen.
                    release();
                    const scroll = findActor('kompas-results').vadjustment;
                    scroll.value = scroll.upper - scroll.page_size;
                    await waitFor('a decode of the last rows', () => {
                        release();
                        return rowImage(target, items()[15].id) !== null;
                    });
                    assert(rowImage(target, items()[6].id) === null, `${started()} decodes, a row off screen among them`);
                });
            });
            for (const [what, drop] of [
                ['closing', (target) => target.close()],
                ['clearing', () => keeper().clear()],
            ]) {
                const failures = kompasLogLines(THUMBNAIL_FAILED);
                await withHeldDecodes(async ({ held, release }) => {
                    await withView(async (target) => {
                        await waitFor('a decode under way', () => held.length === 1);
                        drop(target);
                        release();
                        await waitOut(200);
                        assert(findActors('kompas-row-image').length === 0, `${what}: a thumbnail shows`);
                    });
                });
                assert(kompasLogLines(THUMBNAIL_FAILED) === failures, `${what}: the dropped decode was reported`);
            }
        });
    });
}

// Section 10.12: an image that cannot be decoded keeps its icon, in the row and in the pane,
// and is reported without retrying.
async function clipboardViewBrokenImage() {
    await withHistory(async () => {
        await copyContent('image/png', png(9, 9));
        const rows = kompasLogLines(THUMBNAIL_FAILED);
        await withView(async (target, keyboard) => {
            await waitFor('a log line for the thumbnail', () => kompasLogLines(THUMBNAIL_FAILED) === rows + 1);
            const row = rowFor(target, items()[0].id);
            assert(childNamed(row, 'kompas-row-image') === null && childNamed(row, 'kompas-row-icon') !== null, 'no icon');
            const pane = kompasLogLines(PANE_FAILED);
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('a log line for the pane', () => kompasLogLines(PANE_FAILED) > pane);
            const actor = findActor('kompas-preview');
            assert(childNamed(actor, 'kompas-preview-image') === null && childNamed(actor, 'kompas-preview-icon').visible, 'the pane has no icon');
            target.setQuery('image');
            await waitOut(200);
            assert(kompasLogLines(THUMBNAIL_FAILED) === rows + 1, 'the broken image was decoded again');
        });
    });
}

// Section 10.12: the pane shows a text's lines and a larger picture, never enlarged, and the
// row it describes.
async function clipboardViewPane() {
    await withHistory(async () => {
        await copyImage(30, 20);
        await copyImage(1600, 800);
        await copy(`${MARK} line one\n${MARK} line two`);
        const [text, large, small] = items().map((item) => item.id);
        await withView(async (target, keyboard) => {
            tapKey(keyboard, Clutter.KEY_F9);
            const pane = () => findActor('kompas-preview');
            const details = () => childNamed(pane(), 'kompas-preview-details');
            await waitFor('the text', () => details().text === `${MARK} line one\n${MARK} line two`);
            const describes = () => {
                const relation = rowFor(target, target.resultIds[selectedRow()]).get_accessible().ref_relation_set().get_relation_by_type(Atk.RelationType.DESCRIBED_BY);
                return relation?.get_target().includes(details().get_accessible()) ?? false;
            };
            assert(describes(), 'the row is not described by the pane');
            const image = () => childNamed(pane(), 'kompas-preview-image');
            await selectResult(keyboard, target, large);
            await waitFor('the large picture', () => image() !== null && image().has_allocation());
            assert(details().text === 'Just now', `the details read ${details().text}`);
            await waitForImage(target, large);
            assert(image().width > rowImage(target, large).width * 4, `${image().width} px in the pane`);
            await selectResult(keyboard, target, small);
            await waitFor('the small picture', () => image()?.width === 30);
            assert(image().height === 20, `${image().width} × ${image().height}`);
            await selectResult(keyboard, target, text);
            await waitFor('the text again', () => details().text.startsWith(MARK) && image() === null);
        });
    });
}

// Section 10.12: a copy made while the view is open shows, and the item you chose stays
// selected.
async function clipboardViewLive() {
    await withHistory(async () => {
        await copy(`${MARK} older`);
        await copy(`${MARK} newer`);
        await withView(async (target, keyboard) => {
            const chosen = items()[1].id;
            await selectResult(keyboard, target, chosen);
            await copy(`${MARK} arrived`);
            assert(names()[0] === `${MARK} arrived` && target.resultIds.length === 3, names().join());
            assert(target.resultIds[selectedRow()] === chosen, `row ${selectedRow()} is selected`);
            target.setQuery('');
            target.setQuery(`${MARK} a`);
            await copy('zzunlisted');
            assert(names().join() === `${MARK} arrived`, names().join());
        });
    });
}

// Section 10.12: disable() with the view open leaves no actor, and a screen lock's disable()
// and enable() keep the items for the next view.
async function clipboardViewDisable() {
    const stateObj = kompas().stateObj;
    await withHistory(async () => {
        await copy(`${MARK} across a lock`);
        const target = popup();
        target.open();
        try {
            await withKeyboard(async (keyboard) => {
                await openAll(keyboard, target);
                stateObj.disable();
            });
            const left = kompasActors();
            assert(left.length === 0, `actors left: ${left.join(', ')}`);
            assert(!stageTexts().some((text) => text.includes(MARK)), 'a text is left on the stage');
        } finally {
            if (!popup()) stateObj.enable();
            popup().close();
        }
        await withView(async () => {
            assert(names().join() === `${MARK} across a lock`, names().join());
        });
    });
}

// Section 10.12: opening the view and closing it in the same tick, twice over, leaves it shut
// and in the normal view, and an open popup can switch to it.
async function clipboardViewSameTick() {
    await withHistory(async () => {
        await copy(`${MARK} same tick`);
        const target = popup();
        kompas().stateObj.openClipboard();
        target.close();
        assert(!target.isOpen && !inView(), 'the popup is open or in the view');
        assertNothingLeft('after one tick');
        kompas().stateObj.openClipboard();
        target.close();
        await withOpenPopup(async () => {
            assert(!inView() && target.resultIds.every((id) => !id.startsWith('clip:')), listed(target));
            kompas().stateObj.openClipboard();
            assert(inView() && names().join() === `${MARK} same tick`, names().join());
        });
        assert(Main.modalCount === 0, `${Main.modalCount} grabs are left`);
    });
}

// Section 10.12: a click on the command's row opens the view from an idle callback.
async function clipboardViewClickOpens() {
    await withHistory(async () => {
        await copy(`${MARK} clicked open`);
        await withOpenPopup(async (target) => {
            await searchFor(target, 'clipboard hist', HISTORY_ID);
            await withPointer(async (pointer) => {
                await moveToCentre(pointer, rowFor(target, HISTORY_ID));
                click(pointer);
                await waitFor('the clipboard view', () => inView());
            });
            assert(target.isOpen && names().join() === `${MARK} clicked open`, names().join());
        });
    });
}

// Section 5.2 and section 10.12: the view in high contrast, Large Text and right to left.
async function clipboardViewStyles() {
    await withHistory(async () => {
        await copy(`${MARK} styled`);
        await copyImage(400, 200);
        const id = items()[0].id;
        const measure = async () => {
            let size = 0;
            await withView(async (target) => {
                await waitForImage(target, id);
                size = rowImage(target, id).width;
                const box = findActor('kompas-box');
                assert(box.width <= Main.layoutManager.primaryMonitor.width * 0.9 + 1, `the box is ${box.width} px`);
            });
            return size;
        };
        const normal = await measure();
        const iface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        await withSetting(iface, 'text-scaling-factor', new GLib.Variant('d', 1.5), async () => {
            const large = await measure();
            assert(large > normal, `Large Text gives ${large} px, without it ${normal}`);
        });
        await setHighContrast(true);
        try {
            await withView(async (target) => {
                const row = rowFor(target, items()[1].id);
                assert(childNamed(row, 'kompas-row-description').opacity === 255, 'line 2 is dimmed');
                assert(findActor('kompas-box').has_style_class_name('kompas-high-contrast'), 'no class');
            });
        } finally {
            await setHighContrast(false);
        }
        await withView(async (target) => {
            const root = findActor('kompas-popup');
            const old = root.get_text_direction();
            await waitForImage(target, id);
            const x = (name) => childNamed(rowFor(target, id), name).get_transformed_position()[0];
            try {
                await waitFor('the picture left of the name', () => x('kompas-row-image') < x('kompas-row-text'));
                root.set_text_direction(Clutter.TextDirection.RTL);
                await waitFor('the picture right of the name', () => x('kompas-row-image') > x('kompas-row-text'));
            } finally {
                root.set_text_direction(old);
            }
        });
    });
}

// Section 13.2: pictures of the view for a person to look at, with --screenshots.
async function clipboardViewScreenshots() {
    const folder = GLib.getenv('KOMPAS_TEST_SCREENSHOTS');
    if (!folder) return;
    await setAnimations(false);
    const shot = async (name) => {
        const box = findActor('kompas-box');
        await waitFor('the popup to be laid out', () => box.has_allocation());
        await waitOut(400);
        await saveScreenshot(box, name);
    };
    try {
        await withHistory(async () => {
            await copy('Invented meeting notes for the harbour committee\nSecond line of the notes\nThird line');
            await copyImage(1920, 1080, 0x26a269ff);
            await copy('https://example.org/an/invented/address');
            await copyImage(200, 400, 0xc01c28ff);
            await copy('Invented shopping list: apples, pears');
            for (const [scheme, name] of [['default', 'dark'], ['prefer-light', 'light']]) {
                await setColorScheme(scheme);
                await withView(async (target, keyboard) => {
                    await waitForImage(target, items()[1].id);
                    await shot(`clipboard-${name}`);
                    tapKey(keyboard, Clutter.KEY_F9);
                    await selectResult(keyboard, target, items()[4].id);
                    await waitOut(300);
                    await shot(`clipboard-pane-text-${name}`);
                    await selectResult(keyboard, target, items()[3].id);
                    await waitOut(400);
                    await shot(`clipboard-pane-image-${name}`);
                    tapKey(keyboard, Clutter.KEY_Tab);
                    await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
                    await shot(`clipboard-actions-${name}`);
                    tapKey(keyboard, Clutter.KEY_Escape);
                    await waitFor('the rows', () => findActors('kompas-action-row').length === 0);
                    target.setQuery('nowhere at all');
                    await shot(`clipboard-nothing-found-${name}`);
                });
            }
            await setColorScheme('default');
            await setHighContrast(true);
            try {
                await withView(async (target) => {
                    await waitForImage(target, items()[1].id);
                    await shot('clipboard-high-contrast');
                });
            } finally {
                await setHighContrast(false);
            }
            keeper().clear();
            await withView(async () => shot('clipboard-empty'));
        });
    } finally {
        await setColorScheme('default');
        await setAnimations(true);
    }
}

export const clipboardViewChecks = [
    ['clipboard-view-opens', clipboardViewOpens],
    ['clipboard-view-small-image', clipboardViewSmallImage],
    ['clipboard-view-search', clipboardViewSearch],
    ['clipboard-view-empty', clipboardViewEmpty],
    ['clipboard-view-private', clipboardViewPrivate],
    ['clipboard-view-escape', clipboardViewEscape],
    ['clipboard-view-backspace', clipboardViewBackspace],
    ['clipboard-view-hotkey', clipboardViewHotkey],
    ['clipboard-view-actions', clipboardViewActions],
    ['clipboard-view-copy', clipboardViewCopy],
    ['clipboard-view-remove', clipboardViewRemove],
    ['clipboard-view-save', clipboardViewSave],
    ['clipboard-view-save-fails', clipboardViewSaveFails],
    ['clipboard-view-pastes', clipboardViewPastes],
    ['clipboard-view-image-paste', clipboardViewImagePaste],
    ['clipboard-view-closes', clipboardViewCloses],
    ['clipboard-view-cleared', clipboardViewCleared],
    ['clipboard-view-decodes', clipboardViewDecodes],
    ['clipboard-view-broken-image', clipboardViewBrokenImage],
    ['clipboard-view-pane', clipboardViewPane],
    ['clipboard-view-live', clipboardViewLive],
    ['clipboard-view-disable', clipboardViewDisable],
    ['clipboard-view-same-tick', clipboardViewSameTick],
    ['clipboard-view-click-opens', clipboardViewClickOpens],
    ['clipboard-view-styles', clipboardViewStyles],
    ['clipboard-view-screenshots', clipboardViewScreenshots],
];
