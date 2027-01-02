// Checks for the sizes and alignment of the result layout (docs/architecture.md sections 5.9 to
// 5.12). They measure allocations, not styles, except where a colour is what they check.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import { withMixedResults } from './card-checks.js';
import { FAST_PROVIDER, MANY_IDS, MANY_TERM, PICTURE_TERM, PREVIEW, QUIET_TERM, providerResultId, testProviders, withProviderQuery } from './fake-providers.js';
import {
    APP_ID,
    LAUNCH_ID,
    WEB_ID,
    assert,
    blend,
    childNamed,
    click,
    contrast,
    findActor,
    findActors,
    hoverUntil,
    isTile,
    rowFor,
    say,
    searchFor,
    selectResult,
    selectedRow,
    setColorScheme,
    settings,
    tapKey,
    waitFor,
    waitForLayout,
    withKeyboard,
    withOpenPopup,
    withPointer,
    withSetting,
} from './helpers.js';
import { linkId } from './quick-link-checks.js';
import { resultId, writeFixtures } from './preview-checks.js';

const LINK_ID = linkId('https://invented.invalid/kompas');
const MANY_ID = providerResultId(FAST_PROVIDER, MANY_IDS[0]);
const NARROW = () => new GLib.Variant('u', 30);

function extents(actor) {
    const rect = actor.get_transformed_extents();
    const [x, y, width, height] = [rect.get_x(), rect.get_y(), rect.get_width(), rect.get_height()];
    return { x, y, width, height, right: x + width, bottom: y + height };
}

// An em of the box's font in pixels, from the row of the web search, which is 2.6em high.
function em(target) {
    return extents(rowFor(target, WEB_ID)).height / 2.6;
}

function tiles() {
    return findActors('kompas-row').filter(isTile);
}

function laidOut() {
    return findActors('kompas-row').every((row) => row.has_allocation());
}

async function settled(target, ids) {
    await waitFor('every provider to answer', () => !target.searching);
    await waitForLayout(target, ids);
    await waitFor('the rows to be laid out', laidOut);
}

// Section 5.12: six tiles keep their whole width beside a scroll bar in the default popup.
async function tilesBesideScrollBar() {
    await withSetting(settings(), 'list-rows', new GLib.Variant('u', 4), () =>
        withMixedResults(async (target) => {
            await settled(target, [...target.resultIds]);
            const scroll = findActor('kompas-results');
            await waitFor('the list to scroll', () => scroll.vscrollbar_visible);
            await waitFor('the rows to be laid out', laidOut);
            const size = em(target);
            const wanted = tiles()[0].get_parent().get_theme_node().get_length('-kompas-tile-width');
            const widths = tiles().map((tile) => extents(tile).width);
            say(`NOTE em ${size}, tile ${widths[0]}, wanted ${wanted}, list ${extents(findActor('kompas-results-list')).width} of ${extents(scroll).width}`);
            assert(widths.length === 6, `${widths.length} tiles beside the scroll bar`);
            assert(widths.every((width) => Math.abs(width - wanted) <= 1), `tiles of ${widths} px, wanted ${wanted}`);
            assert(wanted >= 7.5 * size, `a tile is ${wanted / size} em wide`);
        }),
    );
}

// Section 5.12: the actions button stands in the tile's corner beside the icon, in both directions.
async function tilesButtonBesideIcon() {
    await withOpenPopup(async (target) => {
        const root = findActor('kompas-popup');
        const old = root.get_text_direction();
        try {
            for (const rtl of [false, true]) {
                root.set_text_direction(rtl ? Clutter.TextDirection.RTL : Clutter.TextDirection.LTR);
                target.setQuery('');
                await searchFor(target, 'Kompas Test', APP_ID);
                await settled(target, [APP_ID, WEB_ID]);
                const tile = rowFor(target, APP_ID);
                const button = childNamed(tile, 'kompas-row-actions');
                await waitFor('the button to be laid out', () => button.visible && button.has_allocation());
                const [whole, own, icon] = [tile, button, childNamed(tile, 'kompas-row-icon')].map(extents);
                const overlap = rtl ? own.right - icon.x : icon.right - own.x;
                say(`NOTE button ${own.width} by ${own.height} px, ${overlap} px over the icon${rtl ? ', right to left' : ''}`);
                assert(overlap <= 0.5, `the button covers ${overlap} px of the icon`);
                assert(own.x >= whole.x - 0.5 && own.right <= whole.right + 0.5 && own.y >= whole.y - 0.5, 'the button leaves its tile');
                assert(own.width >= 1.55 * em(target) && own.width === own.height, `the button is ${own.width} by ${own.height} px`);
            }
        } finally {
            root.set_text_direction(old);
        }
    });
}

// Section 5.10: in a narrow popup the heading's name and count are one line above the rows, which
// take the card's whole width, and a click on the heading still opens the app.
async function headingAboveRows() {
    await withSetting(settings(), 'popup-width', NARROW(), () =>
        withProviderQuery(MANY_TERM, async (target) => {
            await searchFor(target, MANY_TERM, MANY_ID);
            await settled(target, [MANY_ID]);
            const row = rowFor(target, MANY_ID);
            const card = row.get_parent().get_parent();
            const heading = childNamed(card, 'kompas-group-header');
            await waitFor('the heading to be laid out', () => heading.has_allocation());
            const [name, more] = ['kompas-group-name', 'kompas-group-more'].map((part) => childNamed(heading, part));
            const [head, line, first, whole] = [heading, name, row, card].map(extents);
            const count = extents(more);
            assert(head.bottom <= first.y + 0.5, `the heading ends at ${head.bottom}, its first row starts at ${first.y}`);
            assert(first.x - whole.x <= em(target) && whole.right - first.right <= em(target), `a row at ${first.x}-${first.right} in a card at ${whole.x}-${whole.right}`);
            assert(name.clutter_text.get_layout().get_line_count() === 1, 'the name takes more than one line');
            assert(more.visible && count.x >= line.right && count.y < line.bottom && count.bottom > line.y, 'the count is not beside the name');
            assert(!childNamed(heading, 'kompas-group-icon').visible, 'the narrow heading shows its icon');
            await withPointer(async (pointer) => {
                await hoverUntil(pointer, heading, 'the pointer to reach the heading', () => heading.hover);
                click(pointer);
                await waitFor('the click to open the app', () => testProviders.fast.launched.length === 1);
            });
        }),
    );
}

// The x where the row's icon starts, counted from the start side of the list.
function iconStart(target, id, rtl) {
    const icon = extents(childNamed(rowFor(target, id), 'kompas-row-icon'));
    const list = extents(findActor('kompas-results-list'));
    return rtl ? list.right - icon.right : icon.x - list.x;
}

// Section 5.10: a heading beside its rows is 10.5em wide, whatever it holds.
function assertHeadingWidths(target) {
    const wide = findActors('kompas-group-header').filter((heading) => heading.has_style_class_name('kompas-wide'));
    for (const heading of wide) {
        const { width } = extents(heading);
        assert(Math.abs(width - 10.5 * em(target)) <= 2, `a heading is ${width} px wide`);
    }
}

// Section 5.10: the web search row stands in a card headed Web, which no app stands behind.
function assertWebCard(target) {
    const card = rowFor(target, WEB_ID).get_parent().get_parent();
    assert(card.has_style_class_name('kompas-card') && card === findActor('kompas-results-list').get_last_child(), 'the web row is not in a last card');
    const heading = childNamed(card, 'kompas-group-header');
    const name = childNamed(heading, 'kompas-group-name').text;
    assert(name === 'Web', `the web card is headed ${name}`);
    const icon = childNamed(heading, 'kompas-group-icon').gicon.get_names()[0];
    assert(icon === 'web-browser-symbolic', `the web card's icon is ${icon}`);
    assert(!(heading instanceof St.Button), 'the web heading is a button');
    assert(childNamed(heading, 'kompas-group-arrow') === null, 'the web heading has an arrow');
    assert(!childNamed(heading, 'kompas-group-more').visible, 'the web heading has a count');
}

// Section 5.10: the web search row starts where the results of the other cards do, and stays
// there without another card, so it does not move sideways while you type.
async function webRowLinesUp() {
    const both = async (rtl) => {
        let beside = 0;
        await withMixedResults(async (target) => {
            await settled(target, [LINK_ID, WEB_ID]);
            assertWebCard(target);
            assertHeadingWidths(target);
            const [link, web] = [LINK_ID, WEB_ID].map((id) => iconStart(target, id, rtl));
            beside = web;
            // St rounds each length of the sum to whole pixels on its own.
            assert(Math.abs(link - web) <= 1, `the web icon starts at ${web} px, a result's at ${link}${rtl ? ', right to left' : ''}`);
        });
        await withOpenPopup(async (target) => {
            await searchFor(target, 'Kompas Test', APP_ID);
            await settled(target, [APP_ID, WEB_ID]);
            assertWebCard(target);
            const alone = iconStart(target, WEB_ID, rtl);
            assert(Math.abs(alone - beside) <= 1, `with no other card the web icon starts at ${alone} px, beside cards at ${beside}`);
        });
    };
    const root = findActor('kompas-popup');
    const old = root.get_text_direction();
    const inBothDirections = async () => {
        await both(false);
        try {
            root.set_text_direction(Clutter.TextDirection.RTL);
            await both(true);
        } finally {
            root.set_text_direction(old);
        }
    };
    await inBothDirections();
    await withSetting(settings(), 'popup-width', NARROW(), inBothDirections);
}

function headingNamed(name) {
    const heading = findActors('kompas-group-header').find((actor) => childNamed(actor, 'kompas-group-name').text === name);
    assert(heading, `no ${name} heading`);
    return heading;
}

// The button heading of the only provider card, and the row beside it.
async function providerHeading(target) {
    await searchFor(target, MANY_TERM, MANY_ID);
    await settled(target, [MANY_ID]);
    const row = rowFor(target, MANY_ID);
    const heading = childNamed(row.get_parent().get_parent(), 'kompas-group-header');
    await waitFor('the heading to be laid out', () => heading.has_allocation());
    return { row, heading };
}

// Section 5.11: a heading that opens its app shows an arrow inside it and stands apart from the
// rows, and its name keeps the room for a long word.
async function headingArrow() {
    await withProviderQuery(MANY_TERM, async (target) => {
        const { row, heading } = await providerHeading(target);
        const arrow = childNamed(heading, 'kompas-group-arrow');
        assert(arrow?.icon_name === 'go-next-symbolic', `the arrow is ${arrow?.icon_name}`);
        const [head, mark, first] = [heading, arrow, row].map(extents);
        assert(mark.x >= head.x && mark.right <= head.right + 0.5, `the arrow at ${mark.x}-${mark.right} leaves the heading ${head.x}-${head.right}`);
        assert(first.x - head.right >= 3, `the row starts ${first.x - head.right} px after the heading`);
        const name = childNamed(heading, 'kompas-group-name');
        const layout = () => name.clutter_text.get_layout();
        name.text = 'Characters';
        await waitFor('a long word on one line', () => name.has_allocation() && layout().get_line_count() === 1 && !layout().is_ellipsized());
        name.text = 'Kompas Launch App';
        await waitFor('a three-word name whole on two lines', () => name.has_allocation() && layout().get_line_count() === 2 && !layout().is_ellipsized());
    });
    await withMixedResults(async () => {
        assert(childNamed(headingNamed('Windows'), 'kompas-group-arrow') === null, 'a plain heading has an arrow');
    });
}

// Section 5.11: right to left, the arrow points to the left. The check sets the direction on
// Kompas's root alone, which St does not mirror an icon for, so Kompas names the other arrow.
async function headingArrowRightToLeft() {
    const root = findActor('kompas-popup');
    const old = root.get_text_direction();
    try {
        root.set_text_direction(Clutter.TextDirection.RTL);
        await withProviderQuery(MANY_TERM, async (target) => {
            const { row, heading } = await providerHeading(target);
            const arrow = childNamed(heading, 'kompas-group-arrow');
            assert(arrow.icon_name === 'go-previous-symbolic', `the arrow is ${arrow.icon_name}`);
            const [head, first, mark, name] = [heading, row, arrow, childNamed(heading, 'kompas-group-name')].map(extents);
            say(`NOTE heading ${head.x}-${head.right}, arrow ${mark.x}-${mark.right}, name ${name.x}-${name.right}, row to ${first.right}`);
            assert(mark.width > 0 && mark.x >= head.x && mark.right <= name.x + 0.5, `the arrow at ${mark.x}-${mark.right} is not before the name in the heading at ${head.x}`);
            assert(head.x - first.right >= 3, `the row ends ${head.x - first.right} px before the heading`);
        });
    } finally {
        root.set_text_direction(old);
    }
}

// Section 5.9: with nothing to show the pane takes no room, once no provider is searching.
async function paneEmptyTakesNoRoom() {
    await withProviderQuery('', async (target) => {
        await searchFor(target, 'Kompas Test', APP_ID);
        await settled(target, [APP_ID, WEB_ID]);
        const box = findActor('kompas-box');
        const pane = () => findActor('kompas-preview');
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('the pane', () => pane().visible && pane().has_allocation());
            const withPane = extents(box).height;
            target.setQuery(QUIET_TERM);
            await waitFor('the slow provider to hold the query', () => testProviders.slow.pending.length > 0);
            await waitFor('the No results state', () => target.resultIds.join() === WEB_ID && selectedRow() === -1);
            assert(target.searching && pane().visible, 'the pane left while a provider searches');
            testProviders.slow.release();
            await waitFor('the pane to leave', () => !pane().visible && box.has_allocation());
            const without = extents(box).height;
            assert(without < withPane, `the popup is ${without} px high, ${withPane} with the pane's result`);
            // Closing the pane then changes the width alone.
            const width = extents(box).width;
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('the popup to narrow', () => extents(box).width < width);
            assert(Math.abs(extents(box).height - without) <= 0.5, `the empty pane took ${without - extents(box).height} px`);
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('the popup to widen', () => extents(box).width === width);
            await searchFor(target, 'Kompas Test', APP_ID);
            await waitFor('the pane to come back', () => pane().visible && pane().has_allocation());
        });
    });
}

// Section 5.9: the pane gives an icon less height than a picture, the same for every app.
async function paneIconHeight() {
    writeFixtures();
    const visual = () => childNamed(findActor('kompas-preview'), 'kompas-preview-visual');
    const heights = [];
    await withOpenPopup(async (target) => {
        await searchFor(target, 'Kompas', APP_ID);
        await searchFor(target, 'Kompas', LAUNCH_ID);
        await settled(target, [APP_ID, LAUNCH_ID, WEB_ID]);
        await withKeyboard(async (keyboard) => {
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('the pane', () => findActor('kompas-preview').visible);
            for (const id of [APP_ID, LAUNCH_ID]) {
                await selectResult(keyboard, target, id);
                await waitFor('the visual to be laid out', () => visual().has_allocation());
                heights.push(extents(visual()).height / em(target));
            }
        });
    });
    await withProviderQuery(PICTURE_TERM, async (target) => {
        await searchFor(target, PICTURE_TERM, resultId(PREVIEW.thumbed));
        await settled(target, [resultId(PREVIEW.thumbed)]);
        await withKeyboard(async (keyboard) => {
            await selectResult(keyboard, target, resultId(PREVIEW.thumbed));
            tapKey(keyboard, Clutter.KEY_F9);
            await waitFor('the thumbnail', () => findActors('kompas-preview-image').length === 1);
            await waitFor('the visual to be laid out', () => visual().has_allocation());
            heights.push(extents(visual()).height / (extents(rowFor(target, WEB_ID)).height / 2.6));
        });
    });
    say(`NOTE visual heights in em ${heights.map((value) => value.toFixed(2))}`);
    const [first, second, picture] = heights;
    assert(Math.abs(first - 7) < 0.1 && second === first, `apps get ${first} and ${second} em`);
    assert(Math.abs(picture - 13) < 0.1, `a picture gets ${picture} em`);
}

// `color` on the opaque `base`.
function over(color, base) {
    return { ...blend(color, base), alpha: 255 };
}

// Section 5.10: in the light style the selected row stands out from its card, the card from the
// popup, and the text keeps 4.5:1 on both.
async function lightCardContrast() {
    try {
        await setColorScheme('prefer-light');
        await withMixedResults(async (target) => {
            await settled(target, [LINK_ID]);
            await withKeyboard((keyboard) => selectResult(keyboard, target, LINK_ID));
            const row = rowFor(target, LINK_ID);
            const background = (actor) => actor.get_theme_node().get_background_color();
            const popupColour = background(findActor('kompas-box'));
            assert(popupColour.alpha === 255, `the popup's background has alpha ${popupColour.alpha}`);
            const card = over(background(row.get_parent().get_parent()), popupColour);
            const selected = over(background(row), card);
            const name = childNamed(row, 'kompas-row-name');
            const text = name.get_theme_node().get_foreground_color();
            const description = childNamed(row, 'kompas-row-description');
            const dimmed = { red: text.red, green: text.green, blue: text.blue, alpha: description.opacity };
            const ratios = [contrast(selected, card), contrast(card, popupColour), contrast(text, selected), contrast(dimmed, selected), contrast(dimmed, card)];
            say(`NOTE light contrasts: selected on card, card on popup, name, description, description on card ${ratios.map((value) => value.toFixed(3))}`);
            const [marked, framed, ...read] = ratios;
            assert(marked >= 1.25, `a selected row has a contrast of ${marked.toFixed(3)} with its card`);
            assert(framed >= 1.04, `the card has a contrast of ${framed.toFixed(3)} with the popup`);
            assert(read.every((value) => value >= 4.5), `text contrasts ${read.map((value) => value.toFixed(2))}`);
        });
    } finally {
        await setColorScheme('default');
    }
}

// Section 5.10: beside its rows, a heading's icon starts where the row icon of a card without a
// heading does, in line with the search icon above them.
async function headingIconsLineUp() {
    await withSetting(settings(), 'aliases', new GLib.Variant('a(sss)', [['kompas', LINK_ID, 'Kompas invented link']]), () =>
        withMixedResults(async (target) => {
            await settled(target, [LINK_ID]);
            const box = findActor('kompas-box');
            const start = (actor) => extents(actor).x - extents(box).x;
            const heading = start(childNamed(headingNamed('Windows'), 'kompas-group-icon'));
            const row = start(childNamed(rowFor(target, LINK_ID), 'kompas-row-icon'));
            const entry = findActor('kompas-box').get_first_child();
            // The find icon pads itself, so its glyph starts after that padding.
            const icon = entry.get_primary_icon();
            const search = start(icon) + icon.get_theme_node().get_padding(St.Side.LEFT);
            say(`NOTE icons start at: heading ${heading}, row without a heading ${row}, search ${search}, em ${em(target)}`);
            assert(Math.abs(heading - row) <= 1, `a heading icon starts at ${heading} px, a row icon at ${row}`);
            assert(Math.abs(heading - search) <= 3, `a heading icon starts at ${heading} px, the search icon at ${search}`);
        }),
    );
}

export const layoutChecks = [
    ['heading-icons-line-up', headingIconsLineUp],
    ['tiles-beside-scroll-bar', tilesBesideScrollBar],
    ['tiles-button-beside-icon', tilesButtonBesideIcon],
    ['heading-above-rows', headingAboveRows],
    ['web-row-lines-up', webRowLinesUp],
    ['heading-arrow', headingArrow],
    ['heading-arrow-right-to-left', headingArrowRightToLeft],
    ['pane-empty-takes-no-room', paneEmptyTakesNoRoom],
    ['pane-icon-height', paneIconHeight],
    ['light-card-contrast', lightCardContrast],
];
