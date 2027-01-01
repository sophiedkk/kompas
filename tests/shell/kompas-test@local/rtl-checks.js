// Checks that run in a session whose own direction is right to left, which
// `scripts/test-shell.fish --rtl` starts. The other checks turn only Kompas's root around.

import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import { FAST_PROVIDER, MANY_IDS, MANY_TERM, providerResultId, withProviderQuery } from './fake-providers.js';
import { APP_ID, assert, childNamed, findActor, findActors, rowFor, searchFor, selectResult, tapKey, waitFor, withKeyboard, withOpenPopup } from './helpers.js';

const MANY_ID = providerResultId(FAST_PROVIDER, MANY_IDS[0]);
// How far a colour channel differs from the background where the arrow is drawn.
const DRAWN = 60;

function pixelsOf(actor) {
    const [x, y] = actor.get_transformed_position().map(Math.round);
    const [width, height] = actor.get_transformed_size().map(Math.round);
    const stream = Gio.MemoryOutputStream.new_resizable();
    return new Promise((resolve, reject) => {
        new Shell.Screenshot().screenshot_area(x, y, width, height, stream, (shooter, result) => {
            try {
                shooter.screenshot_area_finish(result);
                stream.close(null);
                const input = Gio.MemoryInputStream.new_from_bytes(stream.steal_as_bytes());
                resolve(GdkPixbuf.Pixbuf.new_from_stream(input, null));
            } catch (error) {
                reject(error);
            }
        });
    });
}

// The mean column of the drawn pixels of each pixel row that has one.
function drawnColumns(pixbuf) {
    const bytes = pixbuf.get_pixels();
    const [channels, stride] = [pixbuf.get_n_channels(), pixbuf.get_rowstride()];
    const means = [];
    for (let y = 0; y < pixbuf.get_height(); y++) {
        const drawn = [];
        for (let x = 0; x < pixbuf.get_width(); x++) {
            if (Math.abs(bytes[y * stride + x * channels] - bytes[0]) > DRAWN) drawn.push(x);
        }
        if (drawn.length > 0) means.push(drawn.reduce((sum, x) => sum + x, 0) / drawn.length);
    }
    return means;
}

// The arrow is a chevron, so its middle lies on the side it points to.
async function pointsTo(icon) {
    let columns = [];
    for (let tries = 0; tries < 50 && columns.length < 5; tries++) {
        await waitFor('the arrow to be laid out', () => icon.has_allocation() && icon.width > 0);
        columns = drawnColumns(await pixelsOf(icon));
    }
    assert(columns.length >= 5, `the arrow ${icon.icon_name} is not drawn`);
    const middle = columns[Math.floor(columns.length / 2)];
    const end = (columns[0] + columns.at(-1)) / 2;
    assert(Math.abs(middle - end) > 1, `the arrow points nowhere: ${middle} against ${end}`);
    return middle > end ? 'right' : 'left';
}

function assertSession() {
    assert(Clutter.get_default_text_direction() === Clutter.TextDirection.RTL, 'the session is left to right');
    assert(findActor('kompas-popup').get_text_direction() === Clutter.TextDirection.RTL, 'the popup is left to right');
}

// Section 7.1: back is to the right, and the arrow is drawn that way.
async function rtlBackArrow() {
    await withOpenPopup(async (target) => {
        assertSession();
        await withKeyboard(async (keyboard) => {
            await searchFor(target, 'Kompas Test', APP_ID);
            await selectResult(keyboard, target, APP_ID);
            tapKey(keyboard, Clutter.KEY_Tab);
            await waitFor('the action list', () => findActors('kompas-action-row').length > 0);
            const way = await pointsTo(childNamed(findActor('kompas-action-header'), 'kompas-back-icon'));
            assert(way === 'right', `the back arrow points ${way}`);
        });
    });
}

// Section 5.11: forward is to the left.
async function rtlHeadingArrow() {
    await withProviderQuery(MANY_TERM, async (target) => {
        assertSession();
        await searchFor(target, MANY_TERM, MANY_ID);
        const heading = childNamed(rowFor(target, MANY_ID).get_parent().get_parent(), 'kompas-group-header');
        const way = await pointsTo(childNamed(heading, 'kompas-group-arrow'));
        assert(way === 'left', `the heading's arrow points ${way}`);
    });
}

export const rtlChecks = [
    ['rtl-back-arrow', rtlBackArrow],
    ['rtl-heading-arrow', rtlHeadingArrow],
];
