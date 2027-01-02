// Checks for the cards of the results (docs/architecture.md section 5.10).

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { FAST_PROVIDER, SLOW_PROVIDER, TALL_IDS, TALL_TERM, providerResultId, testProviders, withProviderQuery } from './fake-providers.js';
import {
    isTile,
    ALPHA_TITLE,
    APP_ID,
    BETA_TITLE,
    WEB_ID,
    assert,
    childNamed,
    click,
    findActor,
    findActors,
    idle,
    listed,
    moveToCentre,
    requireTestWindows,
    rowFor,
    searchFor,
    selectResult,
    selectedRow,
    sendButton,
    setColorScheme,
    setHighContrast,
    settings,
    tapKey,
    testWindow,
    waitFor,
    waitForLayout,
    windowCleanup,
    windowResultId,
    withKeyboard,
    withOpenPopup,
    withPointer,
    withSetting,
} from './helpers.js';
import { linkId } from './quick-link-checks.js';
import { snippetId, withSnippets } from './snippet-checks.js';
import { assertInventedHandler, forgetOpened, opened } from './web-checks.js';

const LINK = 'https://invented.invalid/kompas';
const LINK_ID = linkId(LINK);
const NOTE_ID = snippetId('card-1');
const PROBE_ID = providerResultId(FAST_PROVIDER, 'probe-one');
const PROBE_TWO_ID = providerResultId(FAST_PROVIDER, 'probe-two');
const SLOW_ID = providerResultId(SLOW_PROVIDER, 'slow-one');
const CARD_HEADINGS = 'Quick Links, Snippets, Windows, Web';

const links = (entries) => new GLib.Variant('a(sss)', entries);

function extents(actor) {
    const rect = actor.get_transformed_extents();
    const [x, y, width, height] = [rect.get_x(), rect.get_y(), rect.get_width(), rect.get_height()];
    return { x, y, width, height, right: x + width, bottom: y + height };
}

function list() {
    return findActor('kompas-results-list');
}

// The card that holds the row: the row stands in the card's box of rows.
function cardOf(row) {
    return row.get_parent().get_parent();
}

function headingOf(card) {
    return childNamed(card, 'kompas-group-header');
}

function headingNames() {
    return findActors('kompas-group-name')
        .map((label) => label.text)
        .join(', ');
}

// Lists a result of every card for "Kompas": apps, a quick link, a snippet and the two windows.
export async function withMixedResults(body) {
    await requireTestWindows();
    const windows = [ALPHA_TITLE, BETA_TITLE].map((title) => windowResultId(testWindow(title)));
    try {
        await withSetting(settings(), 'quick-links', links([['Kompas invented link', 'zz1', LINK]]), () =>
            withSnippets([['card-1', 'Kompas invented note', 'Invented note text']], () =>
                withOpenPopup(async (target) => {
                    // No app is named: a narrow row of icons cuts any one of them (section 5.12).
                    for (const id of [LINK_ID, NOTE_ID, ...windows]) await searchFor(target, 'Kompas', id);
                    await waitForLayout(target, [LINK_ID, NOTE_ID, ...windows]);
                    await body(target, windows);
                }),
            ),
        );
    } finally {
        await windowCleanup();
    }
}

function assertHeadingBeside(card, rtl) {
    const heading = extents(headingOf(card));
    const rows = findActors('kompas-row', card).map(extents);
    const name = childNamed(card, 'kompas-group-name').text;
    const beside = rows.every((row) => (rtl ? row.right <= heading.x + 0.5 : heading.right <= row.x + 0.5));
    assert(beside, `the ${name} heading at ${heading.x}-${heading.right} is not beside its rows`);
    assert(Math.abs(heading.y - rows[0].y) <= 1, `the ${name} heading is at y ${heading.y}, its first row at ${rows[0].y}`);
}

function assertCards(target, windows) {
    // Section 5.12: the apps stand in a row of icons without a card behind it.
    const apps = cardOf(rowFor(target, APP_ID));
    assert(apps === list().get_first_child() && headingOf(apps) === null, 'the apps are not in a first row without a heading');
    assert(!apps.has_style_class_name('kompas-card') && apps.get_theme_node().get_background_color().alpha === 0, 'the row of icons has a card behind it');
    assert(headingNames() === CARD_HEADINGS, `headings: [${headingNames()}]`);
    const cards = [LINK_ID, NOTE_ID, windows[0]].map((id) => cardOf(rowFor(target, id)));
    assert(new Set([apps, ...cards]).size === 4, 'two groups share a card');
    assert(cards[2].contains(rowFor(target, windows[1])), 'the two windows are not in one card');
    for (const card of cards) assertHeadingBeside(card, false);
}

// Each card has its own translucent background, and a border in high contrast only.
function assertCardPaint(highContrast) {
    for (const card of findActors('kompas-card')) {
        const node = card.get_theme_node();
        const { alpha } = node.get_background_color();
        assert(alpha > 0 && alpha < 255, `a card's background has alpha ${alpha}`);
        const border = node.get_border_width(St.Side.TOP);
        assert(highContrast ? border > 0 : border === 0, `a card has a ${border} px border, high contrast ${highContrast}`);
    }
}

// Section 5.10: every part of the list shows where the heading of its card says.
async function cardsWithHeadings() {
    try {
        await setColorScheme('prefer-dark');
        await withMixedResults(async (target, windows) => {
            assertCards(target, windows);
            assertCardPaint(false);
            await setHighContrast(true);
            await waitFor('the high contrast border', () => findActors('kompas-card')[0].get_theme_node().get_border_width(St.Side.TOP) > 0);
            await waitForLayout(target, [APP_ID, LINK_ID, NOTE_ID]);
            assertCards(target, windows);
            assertCardPaint(true);
        });
    } finally {
        await setHighContrast(false);
        await setColorScheme('default');
    }
}

// Section 5.10: right to left, the heading is on the right and each row runs from the right.
async function cardsRightToLeft() {
    await withMixedResults(async (target, windows) => {
        const root = findActor('kompas-popup');
        const old = root.get_text_direction();
        try {
            root.set_text_direction(Clutter.TextDirection.RTL);
            const row = () => rowFor(target, LINK_ID);
            const part = (name) => extents(childNamed(row(), name));
            await waitFor('the icon to move right of the name', () => part('kompas-row-icon').x >= part('kompas-row-name').right);
            assert(part('kompas-row-description').right <= part('kompas-row-name').x, 'the description is not left of the name');
            for (const id of [LINK_ID, NOTE_ID, windows[0]]) assertHeadingBeside(cardOf(rowFor(target, id)), true);
        } finally {
            root.set_text_direction(old);
        }
    });
}

// Section 5.10: a long text after a short name: the name keeps its whole width, on the same line.
async function rowDescriptionCut() {
    const text = 'invented words '.repeat(40);
    await withSnippets([['card-1', 'Zqcut note', text]], () =>
        withOpenPopup(async (target) => {
            await searchFor(target, 'Zqcut', NOTE_ID);
            await waitForLayout(target, [NOTE_ID]);
            const row = rowFor(target, NOTE_ID);
            const [name, description] = ['kompas-row-name', 'kompas-row-description'].map((part) => childNamed(row, part));
            const wanted = (label) => label.get_preferred_width(-1)[1];
            assert(name.width >= wanted(name) - 0.5, `the name has ${name.width} of ${wanted(name)} px`);
            assert(description.width < wanted(description), `the description has all of its ${wanted(description)} px`);
            const [first, second] = [name, description].map(extents);
            assert(second.x >= first.right, `the description at ${second.x} is not after the name, which ends at ${first.right}`);
            assert(Math.abs(first.y + first.height / 2 - (second.y + second.height / 2)) <= 2, 'the name and description are not on one line');
            assert(second.right <= extents(row).right, 'the description leaves the row');
        }),
    );
}

// Section 5.10: a named search shows 5 snippets and links; `;` and `!` list all, each in one card.
async function cardsCutAtFive() {
    const many = [1, 2, 3, 4, 5, 6, 7];
    const snippets = many.map((number) => [`card-${number}`, `Zqmany note ${number}`, 'Invented']);
    const bookmarks = many.map((number) => [`Zqmany link ${number}`, `zq${number}`, `${LINK}/${number}`]);
    const count = (target, prefix) => target.resultIds.filter((id) => id.startsWith(prefix)).length;
    await withSetting(settings(), 'quick-links', links(bookmarks), () =>
        withSnippets(snippets, () =>
            withOpenPopup(async (target) => {
                await searchFor(target, 'Zqmany', NOTE_ID);
                assert(count(target, 'snippet:') === 5 && count(target, 'link:') === 5, listed(target));
                for (const [query, prefix] of [
                    [';', 'snippet:'],
                    ['!', 'link:'],
                ]) {
                    target.setQuery(query);
                    await waitFor(`${query} to list all 7`, () => count(target, prefix) === 7);
                    const card = cardOf(findActors('kompas-row')[0]);
                    assert(headingOf(card) !== null && findActors('kompas-row', card).length === 7, `${query} does not list 7 rows in one card`);
                }
            }),
        ),
    );
}

function insideScroll(actor) {
    const view = extents(findActor('kompas-results'));
    const { y, bottom } = extents(actor);
    return y >= view.y - 1 && bottom <= view.bottom + 1;
}

// Section 5.10 with section 5.12: Right goes along the icons, Down and Up through every row of every
// card in order, and the list scrolls along. Up from the first card returns to the icon left.
async function cardsKeys() {
    await withSetting(settings(), 'list-rows', new GLib.Variant('u', 4), () =>
        withMixedResults(async (target) => {
            const count = target.resultIds.length;
            const icons = findActors('kompas-row').filter(isTile).length;
            const adjustment = findActor('kompas-results').vadjustment;
            await waitFor('a list that scrolls', () => adjustment.upper > adjustment.page_size);
            const step = async (keyboard, key, index) => {
                tapKey(keyboard, key);
                await waitFor(`row ${index} to be selected; ${listed(target)}`, () => selectedRow() === index);
                const row = findActors('kompas-row')[index];
                await waitFor(`row ${index} to be in view`, () => insideScroll(row));
                if (isTile(row)) await waitFor('the list to show its top', () => adjustment.value === 0);
                const card = cardOf(row);
                if (findActors('kompas-row', card)[0] === row && headingOf(card) !== null)
                    await waitFor(`the card of row ${index} to show its top`, () => extents(card).y >= extents(findActor('kompas-results')).y - 1);
            };
            await withKeyboard(async (keyboard) => {
                for (let index = 1; index < icons; index++) await step(keyboard, Clutter.KEY_Right, index);
                for (let index = icons; index < count; index++) await step(keyboard, Clutter.KEY_Down, index);
                for (let index = count - 2; index >= icons; index--) await step(keyboard, Clutter.KEY_Up, index);
                await step(keyboard, Clutter.KEY_Up, icons - 1);
                for (let index = icons - 2; index >= 0; index--) await step(keyboard, Clutter.KEY_Left, index);
            });
        }),
    );
}

// Lists a quick link's card above the fast provider's, while the slow one, whose card stands
// between the two, holds its answer.
async function withCardToCome(body) {
    await withSetting(settings(), 'quick-links', links([['kompasprobe invented link', 'zz1', LINK]]), () =>
        withProviderQuery('kompasprobe', async (target) => {
            for (const id of [LINK_ID, PROBE_ID]) await searchFor(target, 'kompasprobe', id);
            await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
            await waitForLayout(target, [LINK_ID, PROBE_ID]);
            await body(target);
        }),
    );
}

async function releaseSlow(target) {
    testProviders.slow.release();
    await waitFor(`${SLOW_ID} in the results`, () => target.resultIds.includes(SLOW_ID));
    await waitForLayout(target, [SLOW_ID]);
    await idle();
}

// Section 5.10: a card that arrives between two cards keeps every other row and card, and the selection,
// whether it stands above or below the selected row.
async function cardsLate() {
    for (const chosen of [LINK_ID, PROBE_TWO_ID]) {
        await withCardToCome(async (target) => {
            await withKeyboard(async (keyboard) => {
                const index = target.resultIds.indexOf(chosen);
                tapKey(keyboard, Clutter.KEY_Down);
                await waitFor('Down to select row 1', () => selectedRow() === 1);
                if (index === 0) tapKey(keyboard, Clutter.KEY_Up);
                else for (let row = 1; row < index; row++) tapKey(keyboard, Clutter.KEY_Down);
                await waitFor(`row ${index} to be selected`, () => selectedRow() === index);
            });
            const ids = [LINK_ID, PROBE_ID, PROBE_TWO_ID];
            const rows = ids.map((id) => rowFor(target, id));
            const cards = rows.map(cardOf);
            await releaseSlow(target);
            assert(target.resultIds.indexOf(SLOW_ID) === 1, `the late card is not between the two: ${listed(target)}`);
            assert(target.resultIds[selectedRow()] === chosen, `${target.resultIds[selectedRow()]} is selected, not ${chosen}`);
            ids.forEach((id, at) => {
                assert(rowFor(target, id) === rows[at] && cardOf(rows[at]) === cards[at], `the late card replaced ${id}`);
            });
        });
    }
}

// Section 5.10: a press on a row, a card arriving below it, and the release still activates the row.
async function cardsLateDuringClick() {
    assertInventedHandler();
    forgetOpened();
    await withCardToCome(async (target) => {
        await withPointer(async (pointer) => {
            const row = rowFor(target, LINK_ID);
            await moveToCentre(pointer, row);
            sendButton(pointer, Clutter.ButtonState.PRESSED);
            await waitFor('the row to be pressed', () => row.pressed);
            await releaseSlow(target);
            assert(rowFor(target, LINK_ID) === row && row.pressed, 'the late card ended the press');
            sendButton(pointer, Clutter.ButtonState.RELEASED);
            await waitFor('the click to close the popup', () => !target.isOpen);
        });
    });
    await waitFor('the link to open', () => opened().length === 1);
    assert(opened()[0] === LINK, `opened ${opened()}`);
    forgetOpened();
}

// A narrow heading is its name above its rows, a wide one its icon and name beside them; both
// keep the name for a screen reader.
function assertNarrow(narrow) {
    for (const heading of findActors('kompas-group-header')) {
        const name = childNamed(heading, 'kompas-group-name').text;
        assert(childNamed(heading, 'kompas-group-text').visible, `the ${name} heading hides its name`);
        assert(childNamed(heading, 'kompas-group-icon').visible !== narrow, `the ${name} heading ${narrow ? 'shows' : 'hides'} its icon`);
        assert(heading.get_accessible().get_name() === name, `the heading is named ${heading.get_accessible().get_name()}, not ${name}`);
    }
}

function assertHeadingAbove(card) {
    const heading = extents(headingOf(card));
    const rows = findActors('kompas-row', card).map(extents);
    const name = childNamed(card, 'kompas-group-name').text;
    assert(rows.every((row) => heading.bottom <= row.y + 0.5), `the ${name} heading is not above its rows`);
}

// Section 5.10: each card with a heading is a grouping under the heading's name, which a screen
// reader speaks as the selection enters it; a card without one has no name.
async function cardsNamed() {
    await withMixedResults(async () => {
        const cards = findActors('kompas-card');
        const got = cards.map((card) => `${card.get_accessible().get_name() ?? ''}:${card.get_accessible().get_role() === Atk.Role.GROUPING}`);
        const wanted = cards.map((card) => {
            const name = childNamed(card, 'kompas-group-name')?.text;
            return name === undefined ? ':false' : `${name}:true`;
        });
        assert(got.join() === wanted.join() && wanted.some((card) => card.endsWith(':true')), `the cards are ${got}, wanted ${wanted}`);
    });
}

// Section 5.10: below 35em of list width, a heading stands above its rows.
async function cardsNarrow() {
    await withSetting(settings(), 'popup-width', new GLib.Variant('u', 30), () =>
        withMixedResults(async (target, windows) => {
            assertNarrow(true);
            for (const id of [LINK_ID, NOTE_ID, windows[0]]) assertHeadingAbove(cardOf(rowFor(target, id)));
        }),
    );
}

// Section 5.10: with Large Text the cards and rows grow, and the preview pane leaves a list under 35em on
// this monitor, so F9 narrows the headings and F9 again widens them.
async function cardsLargeText() {
    const iface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    await withMixedResults(async (target, windows) => {
        const height = () => extents(rowFor(target, APP_ID)).height;
        const normal = height();
        await withSetting(iface, 'text-scaling-factor', new GLib.Variant('d', 1.5), async () => {
            await waitFor('the rows to grow', () => height() > normal * 1.4);
            await withOpenPopup(async (large) => {
                for (const id of [APP_ID, LINK_ID, NOTE_ID, ...windows]) await searchFor(large, 'Kompas', id);
                await waitForLayout(large, [APP_ID, LINK_ID, NOTE_ID, ...windows]);
                assertNarrow(false);
                for (const id of [LINK_ID, NOTE_ID, windows[0]]) assertHeadingBeside(cardOf(rowFor(large, id)), false);
                for (const row of findActors('kompas-row')) assert(extents(row).right <= extents(list()).right + 0.5, 'a row leaves the list');
                const narrowed = () => !childNamed(findActors('kompas-group-header')[0], 'kompas-group-icon').visible;
                await withKeyboard(async (keyboard) => {
                    tapKey(keyboard, Clutter.KEY_F9);
                    await waitFor('the pane to narrow the headings', narrowed);
                    assertNarrow(true);
                    tapKey(keyboard, Clutter.KEY_F9);
                    await waitFor('the headings to widen again', () => !narrowed());
                });
            });
        });
    });
}

// Section 5.10: an alias of a quick link puts it in a first card without a heading, above the apps, and the
// web search row stands last, in its own card.
async function cardsAliasFirst() {
    await withSetting(settings(), 'quick-links', links([['Kompas invented link', 'zz1', LINK]]), () =>
        withSetting(settings(), 'aliases', links([['kompas', LINK_ID, 'Kompas invented link']]), () =>
            withOpenPopup(async (target) => {
                for (const id of [LINK_ID, APP_ID, WEB_ID]) await searchFor(target, 'kompas', id);
                await waitForLayout(target, [LINK_ID, APP_ID, WEB_ID]);
                const [first, second] = list().get_children();
                assert(target.resultIds[0] === LINK_ID && first === cardOf(rowFor(target, LINK_ID)), listed(target));
                assert(headingOf(first) === null, 'the aliased link has a heading');
                assert(second === cardOf(rowFor(target, APP_ID)), 'the apps are not in the second card');
                const last = list().get_last_child();
                assert(last.contains(rowFor(target, WEB_ID)) && childNamed(last, 'kompas-group-name').text === 'Web', 'the web row is not in the Web card');
            }),
        ),
    );
}

// Where the row stands against the part of the list in view, for a failed check's message.
function inView(row) {
    const view = extents(findActor('kompas-results'));
    const { y, bottom } = extents(row);
    return `row at ${y}-${bottom}, view ${view.y}-${view.bottom}, scrolled ${findActor('kompas-results').vadjustment.value}`;
}

async function waitInView(target, id) {
    await waitForLayout(target, [id]);
    await idle();
    const row = rowFor(target, id);
    try {
        await waitFor('the selected row in view', () => insideScroll(row));
    } catch {
        throw new Error(`the selected row is out of view: ${inView(row)}`);
    }
}

// Section 8.1 and section 7.1: going back from the action list, by Escape or Tab, shows the
// selected row, also one below the first screenful.
async function actionsBackScrolls() {
    await withSetting(settings(), 'list-rows', new GLib.Variant('u', 4), () =>
        withMixedResults(async (target, windows) => {
            const id = target.resultIds.filter((each) => windows.includes(each)).at(-1);
            await withKeyboard(async (keyboard) => {
                await selectResult(keyboard, target, id);
                await waitInView(target, id);
                assert(findActor('kompas-results').vadjustment.value > 0, 'the row is in the first screenful');
                for (const back of [Clutter.KEY_Escape, Clutter.KEY_Tab]) {
                    tapKey(keyboard, Clutter.KEY_Tab);
                    await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
                    tapKey(keyboard, back);
                    await waitFor('the results', () => findActors('kompas-action-row').length === 0);
                    assert(target.resultIds[selectedRow()] === id, `${target.resultIds[selectedRow()]} is selected`);
                    await waitInView(target, id);
                }
            });
        }),
    );
}

// Section 5.9: F9 and a smaller monitor narrow the list, which moves the headings above their
// rows, and the selected row stays in view, also when they widen it again. At 37em, a list of
// 33em holds as many icons, so the results themselves stay as they are.
async function cardsResizeKeepsSelected() {
    const narrowed = () => !childNamed(findActors('kompas-group-header')[0], 'kompas-group-icon').visible;
    const real = Main.layoutManager.primaryMonitor;
    const resize = (width) => {
        Main.layoutManager.monitors[real.index] = width === null ? real : { x: real.x, y: real.y, width, height: real.height, index: real.index };
        Main.layoutManager.emit('monitors-changed');
    };
    await withSetting(settings(), 'popup-width', new GLib.Variant('u', 37), () =>
        withSetting(settings(), 'list-rows', new GLib.Variant('u', 4), () =>
            withMixedResults(async (target, windows) => {
                // The last window stands below every card heading, so a narrow list moves it furthest.
                const id = target.resultIds.filter((each) => windows.includes(each)).at(-1);
                const em = extents(rowFor(target, WEB_ID)).height / 2.6;
                const inset = extents(findActor('kompas-box')).width - 37 * em;
                // The monitor whose 90% gives the box this width.
                const monitorFor = (boxEm) => Math.round((boxEm * em + inset) / 0.9);
                const keeps = async (narrow, change) => {
                    change();
                    await waitFor(`the list to ${narrow ? 'narrow' : 'widen'}`, () => narrowed() === narrow);
                    await waitInView(target, id);
                };
                await withKeyboard(async (keyboard) => {
                    try {
                        await selectResult(keyboard, target, id);
                        await waitInView(target, id);
                        assert(!narrowed(), 'the list starts narrow');
                        await keeps(true, () => resize(monitorFor(33)));
                        await keeps(false, () => resize(null));
                        // Room for the list alone, and for a list of 33em beside the 21em of the pane.
                        resize(monitorFor(54));
                        await keeps(true, () => tapKey(keyboard, Clutter.KEY_F9));
                        await keeps(false, () => tapKey(keyboard, Clutter.KEY_F9));
                    } finally {
                        resize(null);
                    }
                });
            }),
        ),
    );
}

// A quick link's card above the fast provider's five rows, in a short list, while the slow
// provider holds the card that arrives between them.
async function withTallCardToCome(width, body) {
    await withSetting(settings(), 'popup-width', new GLib.Variant('u', width), () =>
        withSetting(settings(), 'list-rows', new GLib.Variant('u', 4), () =>
            withSetting(settings(), 'quick-links', links([[`${TALL_TERM} invented link`, 'zz1', LINK]]), () =>
                withProviderQuery(TALL_TERM, async (target) => {
                    const ids = [LINK_ID, ...TALL_IDS.map((id) => providerResultId(FAST_PROVIDER, id))];
                    for (const id of ids) await searchFor(target, TALL_TERM, id);
                    await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
                    await waitForLayout(target, ids);
                    await body(target, ids);
                }),
            ),
        ),
    );
}

// Section 8.1: a late card leaves the scroll position alone while the selected row stays in
// view, also when the heading above that row has scrolled out.
async function cardsLateKeepsScroll() {
    await withTallCardToCome(30, async (target) => {
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_Down);
            await waitFor('Down to select row 1', () => selectedRow() === 1);
            tapKey(keyboard, Clutter.KEY_Up);
            await waitFor('Up to select the link', () => selectedRow() === 0);
        });
        const scroll = findActor('kompas-results');
        const row = rowFor(target, LINK_ID);
        scroll.vadjustment.value += extents(row).y - extents(scroll).y;
        const kept = scroll.vadjustment.value;
        await waitFor('the heading to scroll out', () => kept > 0 && Math.abs(extents(row).y - extents(scroll).y) <= 1);
        await releaseSlow(target);
        await waitInView(target, LINK_ID);
        assert(scroll.vadjustment.value === kept, `the late card moved the list from ${kept} to ${scroll.vadjustment.value}`);
    });
}

// Section 8.1: a late card above the selected row that pushes it out of view scrolls to it.
async function cardsLateShowsSelected() {
    await withTallCardToCome(48, async (target, ids) => {
        const id = ids.at(-1);
        await withKeyboard((keyboard) => selectResult(keyboard, target, id));
        const scroll = findActor('kompas-results');
        const row = rowFor(target, id);
        await waitInView(target, id);
        scroll.vadjustment.value += extents(row).bottom - extents(scroll).bottom;
        await waitFor('the row at the bottom of the view', () => Math.abs(extents(row).bottom - extents(scroll).bottom) <= 1);
        await releaseSlow(target);
        assert(target.resultIds[selectedRow()] === id, `${target.resultIds[selectedRow()]} is selected`);
        await waitInView(target, id);
    });
}

export const cardChecks = [
    ['actions-back-scrolls', actionsBackScrolls],
    ['cards-resize-keeps-selected', cardsResizeKeepsSelected],
    ['cards-late-keeps-scroll', cardsLateKeepsScroll],
    ['cards-late-shows-selected', cardsLateShowsSelected],
    ['cards-with-headings', cardsWithHeadings],
    ['cards-right-to-left', cardsRightToLeft],
    ['row-description-cut', rowDescriptionCut],
    ['cards-cut-at-five', cardsCutAtFive],
    ['cards-keys', cardsKeys],
    ['cards-late', cardsLate],
    ['cards-late-during-click', cardsLateDuringClick],
    ['cards-named', cardsNamed],
    ['cards-narrow', cardsNarrow],
    ['cards-large-text', cardsLargeText],
    ['cards-alias-first', cardsAliasFirst],
];
