// The view that asks for a script's text (docs/architecture.md section 10.13), against the
// stand-ins of fake-systemd.js. Every name and text here is invented.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { testProviders } from './fake-providers.js';
import { compose, withStandIn } from './input-method-checks.js';
import {
    APP_ID,
    HISTORY_PATH,
    KOMPAS_UUID,
    assert,
    childNamed,
    click,
    findActor,
    findActors,
    kompas,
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
    settings,
    tapKey,
    waitFor,
    waitForState,
    withAnnouncements,
    withKeyboard,
    withOpenPopup,
    withOsd,
    withPointer,
    withSetting,
} from './helpers.js';
import { scriptId, text, writeScript } from './script-checks.js';
import { MARK, withRunnable, withScriptHotkey } from './script-run-checks.js';
import { saveScreenshot } from './screenshot-checks.js';

const ROW = 'script-text';
const ICON = 'utilities-terminal-symbolic';
const NEEDS = 'This script needs approval in Kompas Preferences';
const FAILED = 'The script failed';
const TYPING = 'The script did not ask for text, because you are typing';
const TOO_LONG = 'The text is longer than 4 KiB';
// What a shell, systemd or systemd-run would read, and the marks a paste can carry.
const HOSTILE = `-x \${HOME} %h 'a' "b" ;x --property=ExecStartPost=/usr/bin/true <b>${MARK}</b>`;
const BROKEN = `${MARK}\r\none\ntwo\tthree\u2028four\u202efive\u200f`;
const FLAT = `${MARK} one two three fourfive`;

const asking = (hint, ...lines) => text(`# kompas.title: Zqtitle Invented`, `# kompas.text: ${hint}`, ...(lines.length ? lines : ['true']));

function entry() {
    return findActor('kompas-entry');
}

function status() {
    const label = findActor('kompas-no-results');
    return label.visible ? label.text : null;
}

function rowText(target, name) {
    return childNamed(rowFor(target, ROW), name)?.text ?? null;
}

function settle(milliseconds = 400) {
    const end = GLib.get_monotonic_time() + milliseconds * 1000;
    return waitFor(`${milliseconds} ms to pass`, () => GLib.get_monotonic_time() > end, milliseconds + 2000);
}

const inView = (target, hint) => target.isOpen && entry().hint_text === hint && target.resultIds.join() === ROW;

function waitForView(target, hint) {
    return waitFor(`the view of ${hint}`, () => inView(target, hint));
}

// Runs the script's row from the normal search, so the popup is in the view.
async function enterView(keyboard, target, name, hint) {
    await searchFor(target, 'zqtitle', scriptId(name));
    await selectResult(keyboard, target, scriptId(name));
    tapKey(keyboard, Clutter.KEY_Return);
    await waitForView(target, hint);
}

// Runs `body` in the view of an approved script that asks with `hint`.
async function withView(body, { name = `zqtext-${MARK}.sh`, hint = 'Zqhint what to add' } = {}) {
    const contents = asking(hint);
    await withRunnable({ name, contents }, async (stands) => {
        await withOpenPopup(async (target) => {
            await withKeyboard(async (keyboard) => {
                await enterView(keyboard, target, name, hint);
                await body({ ...stands, target, keyboard, name, hint, contents });
            });
        });
    });
}

function textsOnStage() {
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

function historyText() {
    if (!GLib.file_test(HISTORY_PATH, GLib.FileTest.EXISTS)) return '';
    return new TextDecoder().decode(GLib.file_get_contents(HISTORY_PATH)[1]);
}

function assertNothingLeft(what) {
    const held = textsOnStage().filter((value) => value.includes(MARK) || value.includes('Zqhint'));
    assert(held.length === 0, `${what}: ${held.length} texts on the stage are left from the view`);
}

// Sends a key with an effect and waits for it, so every key sent before it has been handled: a
// letter into an empty entry, else Home, because a full entry takes no letter.
async function afterKeys(keyboard) {
    const empty = entry().get_text() === '';
    const text = entry().clutter_text;
    assert(empty || text.cursor_position !== 0, 'the cursor is at the start already');
    tapKey(keyboard, empty ? Clutter.KEY_q : Clutter.KEY_Home);
    await waitFor('the key after the keys', () => (empty ? entry().get_text() === 'q' : text.cursor_position === 0));
}

// The text a started script got: the one argument after its copy.
function argumentsOf({ args }) {
    const end = args.indexOf('--');
    assert(end !== -1 && args.length === end + 3, `systemd-run got ${JSON.stringify(args.slice(end))}`);
    return args[end + 2];
}

function paste(keyboard, value) {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, value);
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
    tapKey(keyboard, Clutter.KEY_v);
    sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
}

// Section 10.13: Enter on a script that asks shows its cleaned hint in an empty entry, which it
// names, over one row that says what Enter does; neither your query nor the clipboard is in it,
// and Enter and Tab on empty text do nothing.
async function scriptTextView() {
    const name = `zqview-${MARK}.sh`;
    const shown = 'Zqhint <b>now</b> $1';
    await withRunnable({ name, contents: asking('Zqhint <b>now\u200b</b> \u202e$1') }, async ({ standIn }) => {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, `${MARK} copied`);
        await withOpenPopup(async (target) => {
            await withKeyboard(async (keyboard) => {
                const root = findActor('kompas-popup');
                let hides = 0;
                const watch = root.connect('notify::visible', () => (hides += root.visible ? 0 : 1));
                try {
                    await enterView(keyboard, target, name, shown);
                } finally {
                    root.disconnect(watch);
                }
                assert(hides === 0, 'the popup closed on the way to the view');
                assert(entry().get_text() === '', `the entry holds ${entry().get_text().length} characters`);
                const named = entry().clutter_text.accessible_name;
                assert(named === shown, `the entry is named ${named}`);
                assert(rowText(target, 'kompas-row-name') === 'Run Zqtitle Invented', rowText(target, 'kompas-row-name'));
                assert(rowText(target, 'kompas-row-description') === null, 'the empty row shows text');
                assert(status() === null, `the status reads ${status()}`);
                if (GLib.getenv('KOMPAS_TEST_SCREENSHOTS')) {
                    await settle();
                    await saveScreenshot(findActor('kompas-box'), 'script-text-empty');
                }
                tapKey(keyboard, Clutter.KEY_Return);
                tapKey(keyboard, Clutter.KEY_Tab);
                await afterKeys(keyboard);
                assert(inView(target, shown) && findActors('kompas-action-row').length === 0, listed(target));
                assert(standIn.calls().length === 0, 'Enter on empty text ran the script');
                target.setQuery('<b>bold</b> & $HOME');
                const label = childNamed(rowFor(target, ROW), 'kompas-row-description');
                assert(label.text === '<b>bold</b> & $HOME' && !label.clutter_text.use_markup, `the row shows ${label.text}`);
                if (GLib.getenv('KOMPAS_TEST_SCREENSHOTS')) {
                    await settle();
                    await saveScreenshot(findActor('kompas-box'), 'script-text-typed');
                }
            });
        });
    });
}

// Section 10.13, with section 10.15: what a shell or systemd would read arrives unchanged, two
// quick presses of Enter run the script once, and the text reaches no log and no history.
async function scriptTextRuns() {
    const logged = logLines(MARK);
    await withView(async ({ target, keyboard, standIn }) => {
        target.setQuery(HOSTILE);
        assert(rowText(target, 'kompas-row-description') === HOSTILE, 'the row shows another text');
        tapKey(keyboard, Clutter.KEY_Return);
        tapKey(keyboard, Clutter.KEY_Return);
        await waitFor('the start', () => standIn.calls().length === 1);
        await settle();
        assert(standIn.calls().length === 1, `${standIn.calls().length} starts`);
        assert(argumentsOf(standIn.calls()[0]) === HOSTILE, `the script got ${argumentsOf(standIn.calls()[0])}`);
        assert(!target.isOpen, 'the popup stayed open');
        assertNothingLeft('after the run');
    });
    await settle();
    assert(logLines(MARK) === logged && logLines('ExecStartPost') === 0, 'a log line holds the text');
    assert(!historyText().includes(MARK) && !historyText().includes(ROW), 'the history holds the text');
}

// Section 10.13: a pasted line break becomes a space, as a control character does, and a mark
// that changes the direction goes, in the row and in what the script gets.
async function scriptTextPasted() {
    await withView(async ({ target, keyboard, standIn }) => {
        paste(keyboard, BROKEN);
        await waitFor('the paste', () => entry().get_text().includes('five'));
        assert(rowText(target, 'kompas-row-description') === FLAT, JSON.stringify(rowText(target, 'kompas-row-description')));
        tapKey(keyboard, Clutter.KEY_Return);
        await waitFor('the start', () => standIn.calls().length === 1);
        assert(argumentsOf(standIn.calls()[0]) === FLAT, JSON.stringify(argumentsOf(standIn.calls()[0])));
    });
}

// Section 10.13: a format character stands in the row as its code point, the two joiners
// excepted, and the script gets the text as it was pasted.
async function scriptTextFormat() {
    const pasted = 'zq\u200Ba\u00ADb\u200Cc\u200Dd\u{E0061}';
    const shown = 'zq⟨U+200B⟩a⟨U+00AD⟩b\u200Cc\u200Dd⟨U+E0061⟩';
    await withView(async ({ target, keyboard, standIn }) => {
        paste(keyboard, pasted);
        await waitFor('the paste', () => entry().get_text() === pasted);
        assert(rowText(target, 'kompas-row-description') === shown, JSON.stringify(rowText(target, 'kompas-row-description')));
        tapKey(keyboard, Clutter.KEY_Return);
        await waitFor('the start', () => standIn.calls().length === 1);
        assert(argumentsOf(standIn.calls()[0]) === pasted, JSON.stringify(argumentsOf(standIn.calls()[0])));
    });
}

// Section 10.13: 4 KiB is counted in UTF-8 bytes. Longer text says why Enter does nothing, also
// a paste that the entry cut; the entry holds its usual length again outside the view.
async function scriptTextTooLong() {
    await withView(async ({ target, keyboard, standIn }) => {
        const refused = async (what) => {
            assert(status() === TOO_LONG, `${what}: the status reads ${status()}`);
            tapKey(keyboard, Clutter.KEY_Return);
            tapKey(keyboard, Clutter.KEY_Tab);
            await afterKeys(keyboard);
            assert(target.isOpen && findActors('kompas-action-row').length === 0, `${what}: ${listed(target)}`);
            assert(standIn.calls().length === 0, `${what}: the script ran`);
        };
        target.setQuery('\u{1F331}'.repeat(1025));
        await refused('four-byte characters');
        if (GLib.getenv('KOMPAS_TEST_SCREENSHOTS')) {
            await settle();
            await saveScreenshot(findActor('kompas-box'), 'script-text-too-long');
        }
        target.setQuery('');
        paste(keyboard, 'x'.repeat(5000));
        await waitFor('the paste', () => entry().get_text().length > 0);
        assert(entry().get_text().length === 4097, `the entry holds ${entry().get_text().length} characters`);
        await refused('a long paste');
        const fits = '\u{1F331}'.repeat(1024);
        target.setQuery(fits);
        assert(status() === null, `the status reads ${status()}`);
        tapKey(keyboard, Clutter.KEY_Return);
        await waitFor('the start', () => standIn.calls().length === 1);
        assert(argumentsOf(standIn.calls()[0]) === fits, 'the script got another text');
        target.open();
        target.setQuery('a'.repeat(5000));
        assert(entry().get_text().length === 4096, `the entry holds ${entry().get_text().length} characters`);
    });
}

// Section 10.13: what is typed in the view reaches no provider, the web row, an alias or the
// pick history.
async function scriptTextPrivate() {
    const aliases = new GLib.Variant('a(sss)', [['zzalias', APP_ID, 'Invented']]);
    await withSetting(settings(), 'aliases', aliases, () =>
        withView(async ({ target }) => {
            await settle(700);
            const calls = () => [testProviders.fast, testProviders.slow].map((state) => state.calls.length).join();
            const [before, file] = [calls(), historyText()];
            for (const query of ['kompasprob', 'zzalias', 'Kompas', '2+2', 'wifi', 'example.org', 'zqtitle']) {
                target.setQuery(query);
                assert(target.resultIds.join() === ROW, `${query}: ${listed(target)}`);
            }
            await settle(700);
            assert(!target.searching && calls() === before, 'a provider was asked');
            assert(historyText() === file, 'the pick history changed');
        }),
    );
}

// Section 10.13: Escape, with text, and a new Backspace in the empty entry go back to the empty
// normal search; closing and disable() in the view leave none of the text behind.
async function scriptTextLeaves() {
    await withView(async ({ target, keyboard, name, hint }) => {
        const back = async (key) => {
            tapKey(keyboard, key);
            await waitFor('the normal search', () => entry().hint_text !== hint);
            assert(target.isOpen && entry().get_text() === '', `the entry holds ${entry().get_text().length} characters`);
            assert(!target.resultIds.includes(ROW), listed(target));
            assert(entry().clutter_text.accessible_name === 'Search', entry().clutter_text.accessible_name);
            assertNothingLeft('after leaving');
        };
        target.setQuery(`${MARK} escape`);
        await back(Clutter.KEY_Escape);
        await enterView(keyboard, target, name, hint);
        await back(Clutter.KEY_BackSpace);

        await enterView(keyboard, target, name, hint);
        target.setQuery(`${MARK} toggle`);
        pressShortcut(keyboard);
        await waitFor('the popup to close', () => !target.isOpen);
        assertNothingLeft('after closing');
        target.open();
        assert(entry().hint_text !== hint && !target.resultIds.includes(ROW), 'the view outlived closing');

        await enterView(keyboard, target, name, hint);
        target.setQuery(`${MARK} disable`);
        assert(Main.extensionManager.disableExtension(KOMPAS_UUID), 'disableExtension refused the uuid');
        try {
            await waitFor('Kompas to become inactive', () => kompas().state === ExtensionState.INACTIVE);
            assertNothingLeft('after disable()');
            assert(Main.modalCount === 0, `${Main.modalCount} grabs are left`);
        } finally {
            Main.extensionManager.enableExtension(KOMPAS_UUID);
            await waitForState('active again', ExtensionState.ACTIVE);
        }
    });
}

// Section 10.13: a hotkey opens the popup in the view, before the folder was ever read and
// after, and runs nothing; a script without a hint gets words of Kompas's own.
async function scriptTextHotkey() {
    for (const [hint, shown] of [['Zqhint by hotkey', 'Zqhint by hotkey'], ['', 'Type the text']]) {
        const name = `zqhot${hint.length}-${MARK}.sh`;
        await withRunnable({ name, contents: asking(hint) }, async ({ standIn }) => {
            await withScriptHotkey(name, async (press) => {
                for (const cached of [false, true]) {
                    press();
                    await waitFor(`the view, cached ${cached}`, () => popup().isOpen && inView(popup(), shown));
                    assert(entry().get_text() === '', 'the entry holds text');
                    await settle();
                    assert(standIn.calls().length === 0, 'the hotkey ran the script');
                    assert(findActor('kompas-row-name').text === 'Run Zqtitle Invented', findActor('kompas-row-name').text);
                    popup().close();
                    await withOpenPopup((target) => searchFor(target, 'zqtitle', scriptId(name)));
                }
            });
        });
    }
}

// Section 10.15: a script that changed, lost its approval or went while its view was open runs
// nothing and says so.
async function scriptTextChanged() {
    const changes = [
        ['a change', NEEDS, (name) => writeScript(name, asking('Zqhint what to add', 'echo changed'))],
        ['no approval', NEEDS, () => settings().set_value('scripts', new GLib.Variant('a(ss)', []))],
        ['a removal', FAILED, (name) => {
            const path = GLib.build_filenamev([GLib.get_user_config_dir(), 'kompas', 'scripts', name]);
            assert(GLib.unlink(path) === 0, 'the script stays');
        }],
    ];
    for (const [what, message, change] of changes) {
        await withView(async ({ target, keyboard, standIn, name }) => {
            target.setQuery(`${MARK} ${what}`);
            change(name);
            await withOsd(message, ICON, () => tapKey(keyboard, Clutter.KEY_Return));
            assert(standIn.calls().length === 0, `the script ran after ${what}`);
            assertNothingLeft(`after ${what}`);
        });
    }
}

// Section 10.13: a click on the script, and Run in its action list, open the view; a click on
// the view's row runs the script.
async function scriptTextClicks() {
    await withView(async ({ target, keyboard, standIn, name, hint }) => {
        const leave = async () => {
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('the normal search', () => entry().hint_text !== hint);
        };
        await leave();
        await searchFor(target, 'zqtitle', scriptId(name));
        await selectResult(keyboard, target, scriptId(name));
        tapKey(keyboard, Clutter.KEY_Tab);
        await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
        const labels = findActors('kompas-action-label').map((label) => label.text).join();
        assert(labels === 'Run,Set Alias…,Set Hotkey…', labels);
        tapKey(keyboard, Clutter.KEY_Return);
        await waitForView(target, hint);
        await leave();
        await withPointer(async (pointer) => {
            await searchFor(target, 'zqtitle', scriptId(name));
            await moveToCentre(pointer, rowFor(target, scriptId(name)));
            click(pointer);
            await waitForView(target, hint);
            target.setQuery(`${MARK} clicked`);
            await waitFor('the row to be laid out', () => rowFor(target, ROW).has_allocation());
            await moveToCentre(pointer, rowFor(target, ROW));
            click(pointer);
            try {
                await waitFor('the start', () => standIn.calls().length === 1);
            } catch (error) {
                throw new Error(`${error.message}; open ${target.isOpen}, ${listed(target)}, pointer ${global.get_pointer().slice(0, 2)}`);
            }
        });
        assert(argumentsOf(standIn.calls()[0]) === `${MARK} clicked`, 'the script got another text');
        assertNothingLeft('after a click');
    });
}

// Section 5.2: a view that opens in the open popup has its hint read out, and the line below it
// once, however much you type after it appeared. The typed text is not read.
async function scriptTextAnnounced() {
    const name = `zqsay-${MARK}.sh`;
    const hint = 'Zqhint what to add';
    await withRunnable({ name, contents: asking(hint) }, async () => {
        await withOpenPopup(async (target) => {
            await withKeyboard(async (keyboard) => {
                await searchFor(target, 'zqtitle', scriptId(name));
                await withAnnouncements(async (said) => {
                    tapKey(keyboard, Clutter.KEY_Return);
                    await waitForView(target, hint);
                    const texts = () => said.map(({ text }) => text).join('|');
                    assert(texts() === hint, `said ${texts()}`);
                    target.setQuery('a'.repeat(4097));
                    target.setQuery('b'.repeat(4097));
                    assert(texts() === `${hint}|${TOO_LONG}`, `said ${texts()}`);
                    target.setQuery('short');
                    target.setQuery('c'.repeat(4097));
                    assert(texts() === `${hint}|${TOO_LONG}|${TOO_LONG}`, `said ${texts()}`);
                });
            });
        });
    });
}

// Section 5.14: while a word is composed in the view, its keys go to the input method: nothing
// runs and the view stays. Afterwards Escape leaves.
async function scriptTextComposing() {
    await withStandIn((inputMethod) =>
        withView(async ({ target, keyboard, standIn, hint }) => {
            await compose(inputMethod, 'にほ');
            for (const key of [Clutter.KEY_Return, Clutter.KEY_Tab, Clutter.KEY_BackSpace, Clutter.KEY_Escape]) {
                const before = inputMethod.got.length;
                tapKey(keyboard, key);
                await waitFor(`the input method to get key ${key}`, () => inputMethod.got.slice(before).includes(key));
            }
            assert(inView(target, hint) && findActors('kompas-action-row').length === 0, listed(target));
            assert(standIn.calls().length === 0, 'a key ran the script');
            await compose(inputMethod, null);
            tapKey(keyboard, Clutter.KEY_Escape);
            await waitFor('Escape to leave the view', () => entry().hint_text !== hint);
        }),
    );
}

// Section 5.6: Ctrl+N and Ctrl+P in the view have one row to move over, and type nothing.
async function scriptTextControlN() {
    await withView(async ({ target, keyboard, standIn, hint }) => {
        target.setQuery(`${MARK} keys`);
        for (const key of [Clutter.KEY_n, Clutter.KEY_p]) {
            sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
            tapKey(keyboard, key);
            sendKey(keyboard, Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
        }
        await afterKeys(keyboard);
        assert(inView(target, hint) && selectedRow() === 0, `row ${selectedRow()}, ${listed(target)}`);
        assert(entry().get_text() === `${MARK} keys`, `the entry holds "${entry().get_text()}"`);
        assert(standIn.calls().length === 0, 'a key ran the script');
    });
}

// Section 10.13: a hotkey's view does not replace a popup in which you opened and typed while
// its script was read, and says so; an open popup with an empty entry switches.
async function scriptTextHotkeyTyping() {
    const name = `zqtyping-${MARK}.sh`;
    const hint = 'Zqhint by hotkey';
    for (const typed of [`${MARK} mine`, '']) {
        await withRunnable({ name, contents: asking(hint), manager: { hold: true } }, async ({ standIn, fake }) => {
            await withScriptHotkey(name, async (press) => {
                press();
                await waitFor('the run to ask for units', () => fake.lists.length === 1);
                await withOpenPopup(async (target) => {
                    target.setQuery(typed);
                    if (typed === '') {
                        fake.release();
                        await waitForView(target, hint);
                        return;
                    }
                    await withOsd(TYPING, ICON, () => fake.release());
                    assert(target.isOpen && entry().get_text() === typed && entry().hint_text !== hint, 'the popup changed');
                });
                assert(standIn.calls().length === 0, 'the script ran');
            });
        });
    }
}

export const scriptTextChecks = [
    ['script-text-view', scriptTextView],
    ['script-text-runs', scriptTextRuns],
    ['script-text-pasted', scriptTextPasted],
    ['script-text-format', scriptTextFormat],
    ['script-text-too-long', scriptTextTooLong],
    ['script-text-private', scriptTextPrivate],
    ['script-text-leaves', scriptTextLeaves],
    ['script-text-hotkey', scriptTextHotkey],
    ['script-text-changed', scriptTextChanged],
    ['script-text-clicks', scriptTextClicks],
    ['script-text-announced', scriptTextAnnounced],
    ['script-text-composing', scriptTextComposing],
    ['script-text-control-n', scriptTextControlN],
    ['script-text-hotkey-typing', scriptTextHotkeyTyping],
];
