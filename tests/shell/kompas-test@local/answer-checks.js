// Checks for the answer row (docs/architecture.md section 10.6), served by the invented
// calculator in fake-calculator.js.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    CALCULATOR_ERROR,
    CALCULATOR_PROVIDER,
    OPEN_LABEL,
    OPEN_PREFIX,
    calculator,
    ownCalculatorName,
    releaseCalculatorName,
    resetCalculator,
    ANSWER_ID,
} from './fake-calculator.js';
import {
    APP_ID,
    HISTORY_PATH,
    WEB_ID,
    accessibleParts,
    assert,
    childNamed,
    clipboardHolds,
    findActor,
    findActors,
    idle,
    kompasLogLines,
    listed,
    rowFor,
    searchFor,
    selectedRow,
    setClipboard,
    tapKey,
    waitFor,
    waitForLayout,
    withKeyboard,
    withOpenPopup,
    withSetting,
} from './helpers.js';
import {
    PASTE_ENTRY_APP,
    PASTE_ENTRY_FILE,
    arrives,
    clearPasteEntryFile,
    hasSeatKeyboard,
    seatKeyboards,
    withPasteTarget,
} from './paste-helpers.js';
import { focusWindow } from './window-helpers.js';

async function withCalculator(body) {
    resetCalculator();
    try {
        await withOpenPopup(body);
    } finally {
        resetCalculator();
    }
}

function providerIds(target) {
    return target.resultIds.filter((id) => id.startsWith(`provider:${CALCULATOR_PROVIDER}:`));
}

function answerRow(target) {
    return rowFor(target, ANSWER_ID);
}

function rowText(target, name) {
    return childNamed(answerRow(target), name)?.text;
}

async function showAnswer(target, query) {
    await searchFor(target, query, ANSWER_ID);
}

// Section 10.6: the answer is first and selected, large, above the query, in a row of the
// ordinary height, and reads like other rows; Calculator's group does not repeat it.
async function answerRowShows() {
    await withCalculator(async (target) => {
        await showAnswer(target, '2+2');
        assert(target.resultIds[0] === ANSWER_ID, listed(target));
        assert(selectedRow() === 0, `row ${selectedRow()} is selected, not the answer`);
        assert(rowText(target, 'kompas-row-name') === '4', `line 1 is ${rowText(target, 'kompas-row-name')}`);
        assert(rowText(target, 'kompas-row-description') === '2+2', `line 2 is ${rowText(target, 'kompas-row-description')}`);
        const parts = accessibleParts(answerRow(target));
        assert(parts.labelActor === '4' && parts.describedBy === '2+2', `a screen reader reads ${JSON.stringify(parts)}`);
        await waitFor('the providers to answer', () => !target.searching);
        assert(providerIds(target).length === 0, `Calculator's group repeats the answer: ${listed(target)}`);
        assert(calculator.asked.join() === '2+2', `Calculator was asked ${calculator.asked.join(' | ')}`);

        await waitForLayout(target, [ANSWER_ID, WEB_ID]);
        const row = answerRow(target);
        const height = (actor) => actor.get_transformed_size()[1];
        // The box is 48em wide at the default popup-width.
        const em = findActor('kompas-box').get_theme_node().get_width() / 48;
        const other = height(rowFor(target, WEB_ID));
        assert(Math.abs(height(row) - 3.75 * em) <= 0.5, `the answer row is ${height(row)} px high, not 3.75em of ${em} px`);
        assert(Math.abs(other - 2.6 * em) <= 0.5, `another row is ${other} px high, not 2.6em of ${em} px`);
        const [, needed] = childNamed(row, 'kompas-row-text').get_preferred_height(-1);
        assert(needed <= height(row), `the two lines need ${needed} px in a row of ${height(row)} px`);
        const fontSize = (name) => childNamed(row, name).get_theme_node().get_font().get_size();
        assert(fontSize('kompas-row-name') > 1.5 * fontSize('kompas-row-description'), 'the answer is not in large text');
    });
}

// Section 10.6: Calculator gets a percentage of a number as a product.
async function answerPercentage() {
    await withCalculator(async (target) => {
        await showAnswer(target, '15% of 80');
        assert(rowText(target, 'kompas-row-name') === '12', `line 1 is ${rowText(target, 'kompas-row-name')}`);
        assert(rowText(target, 'kompas-row-description') === '15% of 80', `line 2 is ${rowText(target, 'kompas-row-description')}`);
        await waitFor('the providers to answer', () => !target.searching);
        assert(calculator.asked.join() === '15%*80', `Calculator was asked ${calculator.asked.join(' | ')}`);
    });
}

async function showActions(keyboard, target) {
    tapKey(keyboard, Clutter.KEY_Tab);
    await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
    return findActors('kompas-action-row').map((row) => childNamed(row, 'kompas-action-label')?.text);
}

// Selects the action `steps` rows below the default one and runs it.
async function runAction(keyboard, target, steps) {
    const labels = await showActions(keyboard, target);
    for (let step = 0; step < steps; step++) tapKey(keyboard, Clutter.KEY_Down);
    await waitFor(`action ${steps} to be selected`, () => findActors('kompas-action-row')[steps].has_style_pseudo_class('selected'));
    tapKey(keyboard, Clutter.KEY_Return);
    await waitFor('the popup to close', () => !target.isOpen);
    return labels;
}

// Section 10.6: Copy calls ActivateResult on the answer and puts its text on the clipboard.
async function answerCopy() {
    setClipboard('kompas-test placeholder');
    await withCalculator(async (target) => {
        await showAnswer(target, '15% of 80');
        await withKeyboard(async (keyboard) => {
            const labels = await runAction(keyboard, target, 1);
            assert(labels.join() === `Paste,Copy,${OPEN_LABEL}`, `actions: ${labels.join()}`);
        });
        await waitFor('ActivateResult', () => calculator.activated.length > 0);
        const [{ id, terms }] = calculator.activated;
        assert(id === '15%*80' && terms.join(' ') === '15%*80', `ActivateResult got ${id} with [${terms.join(', ')}]`);
        await clipboardHolds('12');
    });
}

// Section 10.6: Open in Calculator activates Calculator's entry with the terms it was asked.
async function answerOpen() {
    await withCalculator(async (target) => {
        await showAnswer(target, '15% of 80');
        await withKeyboard((keyboard) => runAction(keyboard, target, 2));
        await waitFor('ActivateResult', () => calculator.activated.length > 0);
        const [{ id, terms }] = calculator.activated;
        assert(id === `${OPEN_PREFIX}15%*80`, `ActivateResult got ${id}`);
        assert(terms.join(' ') === '15%*80', `ActivateResult got the terms [${terms.join(', ')}]`);
    });
}

// Section 4.7: a failing ActivateResult is logged by its D-Bus error name, and Copy still copies.
async function answerCopyFails() {
    setClipboard('kompas-test placeholder');
    const before = kompasLogLines(CALCULATOR_ERROR);
    await withCalculator(async (target) => {
        await showAnswer(target, '2+2');
        calculator.failing = 'ActivateResult';
        await withKeyboard((keyboard) => runAction(keyboard, target, 1));
        await waitFor('a Kompas log line for the failed call', () => kompasLogLines(CALCULATOR_ERROR) > before);
        await clipboardHolds('4');
        assert(kompasLogLines('secret detail') === 0, 'a log line carries the D-Bus error message');
    });
}

// Section 10.6: Enter pastes the answer into the window that had the focus, and no calculation
// reaches the history file (section 8.2).
async function answerPaste() {
    clearPasteEntryFile();
    const history = () => {
        if (!GLib.file_test(HISTORY_PATH, GLib.FileTest.EXISTS)) return '';
        return new TextDecoder().decode(GLib.file_get_contents(HISTORY_PATH)[1]);
    };
    const before = history();
    await withPasteTarget(PASTE_ENTRY_APP, async (window) => {
        await withKeyboard(async (keyboard) => {
            await waitFor('the stand-in keyboard on the seat', hasSeatKeyboard);
            const keyboards = seatKeyboards();
            await focusWindow(window);
            await withCalculator(async (target) => {
                await showAnswer(target, '6*7');
                tapKey(keyboard, Clutter.KEY_Return);
                await waitFor('Enter to close the popup', () => !target.isOpen);
                assert(calculator.activated.length === 0, 'paste back called ActivateResult');
            });
            await arrives(PASTE_ENTRY_FILE, '', '42');
            await waitFor('Kompas to dispose its keyboard after the paste', () => seatKeyboards() === keyboards);
        });
    });
    await idle();
    assert(history() === before, 'an answer changed the history file');
}

// Section 10.6: Calculator's result for anything that is no calculation stays in its group.
async function answerWordInGroup() {
    await withCalculator(async (target) => {
        const id = `provider:${CALCULATOR_PROVIDER}:kompasconstant`;
        await searchFor(target, 'kompasconstant', id);
        assert(!target.resultIds.includes(ANSWER_ID), `a word got an answer row: ${listed(target)}`);
    });
}

// Section 10.6: an app query lists its apps as before, with no answer row.
async function answerNotForApps() {
    await withCalculator(async (target) => {
        await searchFor(target, 'Kompas Test', APP_ID);
        await waitFor('the providers to answer', () => !target.searching);
        assert(!target.resultIds.includes(ANSWER_ID), `an app query got an answer row: ${listed(target)}`);
        assert(target.resultIds[0] === APP_ID && selectedRow() === 0, listed(target));
    });
}

// Waits until the calculation ended and the popup handled it, then expects no answer and the
// "No results" label.
async function expectNoAnswer(target, query) {
    target.setQuery(query);
    const label = findActor('kompas-no-results');
    await waitFor('the No results label', () => label.visible);
    await idle();
    assert(target.resultIds.join() === WEB_ID, listed(target));
}

// Section 6.3: Calculator turned off in Settings gives no answer and gets no call.
async function answerTurnedOff() {
    const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.search-providers' });
    const disabled = new GLib.Variant('as', [...settings.get_strv('disabled'), CALCULATOR_PROVIDER]);
    await withSetting(settings, 'disabled', disabled, () =>
        withCalculator(async (target) => {
            await expectNoAnswer(target, '2+2');
            assert(calculator.asked.length === 0, `the disabled Calculator was asked ${calculator.asked.join()}`);
        }),
    );
}

// Section 4.7: a failing call is logged by its D-Bus error name, without the message.
async function answerCallFails() {
    for (const method of ['GetInitialResultSet', 'GetResultMetas']) {
        const before = kompasLogLines(CALCULATOR_ERROR);
        await withCalculator(async (target) => {
            calculator.failing = method;
            await expectNoAnswer(target, '2+2');
            await waitFor(`a Kompas log line for ${method}`, () => kompasLogLines(CALCULATOR_ERROR) > before);
            assert(kompasLogLines('secret detail') === 0, 'a log line carries the D-Bus error message');
        });
    }
}

// Section 10.6: a reply without metas gives no answer.
async function answerEmptyMetas() {
    await withCalculator(async (target) => {
        calculator.emptyMetas = true;
        await expectNoAnswer(target, '2+2');
    });
}

// Section 6.3: an AutoStart=false Calculator that is not running gives no answer and no log line.
async function answerNotRunning() {
    const before = kompasLogLines('answer:');
    releaseCalculatorName();
    try {
        await withCalculator(async (target) => {
            await expectNoAnswer(target, '2+2');
            assert(kompasLogLines('answer:') === before, 'Kompas logged a Calculator that is not running');
        });
    } finally {
        await ownCalculatorName();
    }
}

async function waitForHeldQuestion() {
    await waitFor('Calculator to hold the question', () => calculator.pending.length > 0);
}

// Section 10.6: a late answer lands on top and is selected, "No results" waits for it, and Enter
// before it arrives runs nothing.
async function answerLate() {
    await withCalculator(async (target) => {
        calculator.held = true;
        target.setQuery('2+2');
        await waitForHeldQuestion();
        const label = findActor('kompas-no-results');
        assert(target.searching && !label.visible, 'the popup does not wait for the answer');
        assert(!target.resultIds.includes(ANSWER_ID) && selectedRow() === -1, listed(target));
        calculator.release();
        await showAnswer(target, '2+2');
        assert(target.resultIds[0] === ANSWER_ID && selectedRow() === 0, listed(target));
        assert(!label.visible, 'the label shows above an answer');
    });
}

// Section 10.6: a new keystroke drops the old answer, and an answer for an older text never lands.
async function answerDropsOld() {
    await withCalculator(async (target) => {
        await showAnswer(target, '2+2');
        calculator.held = true;
        target.setQuery('6*7');
        assert(!target.resultIds.includes(ANSWER_ID), `the old answer stays: ${listed(target)}`);
        await waitForHeldQuestion();
        target.setQuery('firefox');
        // The provider group asks Calculator about this text too, which must not be held.
        calculator.held = false;
        calculator.release();
        await waitFor('the providers to answer', () => !target.searching);
        assert(!target.resultIds.includes(ANSWER_ID), `an old answer landed: ${listed(target)}`);
    });
}

export const answerChecks = [
    ['answer-row', answerRowShows],
    ['answer-percentage', answerPercentage],
    ['answer-copy', answerCopy],
    ['answer-copy-fails', answerCopyFails],
    ['answer-open', answerOpen],
    ['answer-paste', answerPaste],
    ['answer-word-in-group', answerWordInGroup],
    ['answer-not-for-apps', answerNotForApps],
    ['answer-turned-off', answerTurnedOff],
    ['answer-call-fails', answerCallFails],
    ['answer-empty-metas', answerEmptyMetas],
    ['answer-not-running', answerNotRunning],
    ['answer-late', answerLate],
    ['answer-drops-old', answerDropsOld],
];
