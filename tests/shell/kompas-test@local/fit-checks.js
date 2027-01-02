// Checks that the popup fits on its monitor (docs/architecture.md section 5.10). Every name and
// text here is invented.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    assert,
    childNamed,
    findActor,
    findActors,
    requirePopup,
    searchFor,
    selectedRow,
    settings,
    tapKey,
    waitFor,
    withKeyboard,
    withOpenPopup,
    withSetting,
} from './helpers.js';
import { ANSWER_ID } from './answer-checks.js';
import { saveScreenshot } from './screenshot-checks.js';
import { snippetId, withSnippets } from './snippet-checks.js';

const COUNT = 20;
// The room the popup leaves below itself: at least an em of the text at its normal size.
const MARGIN = 16;
// Room for about six letters of a name at twice the normal size, in pixels.
const MIN_NAME = 100;
const LONG = 'Invented harbour minutes, line after line of them. '.repeat(40);
const SNIPPETS = Array.from({ length: COUNT }, (_, n) => [`fit-${n}`, `Zqfit ${String(n).padStart(2, '0')}`, LONG]);

function extents(actor) {
    const rect = actor.get_transformed_extents();
    const [x, y] = [rect.get_x(), rect.get_y()];
    return { x, y, right: x + rect.get_width(), bottom: y + rect.get_height() };
}

function assertWithin(name, bottom) {
    const actor = findActor(name);
    const got = extents(actor).bottom;
    assert(got <= bottom - MARGIN, `${name} ends at ${got}, the monitor's work area at ${bottom}`);
}

// Section 5.9: beside the pane each row has room for the start of its name, and the pane and
// every line in it stay inside the popup.
function assertSharedWidth() {
    const name = childNamed(findActors('kompas-row')[0], 'kompas-row-name');
    const wide = extents(name);
    assert(wide.right - wide.x >= MIN_NAME, `a row's name has ${wide.right - wide.x} px`);
    const box = extents(findActor('kompas-box'));
    for (const part of ['kompas-preview', 'kompas-preview-visual', 'kompas-preview-name', 'kompas-preview-details']) {
        const own = extents(findActor(part));
        assert(own.x >= box.x && own.right <= box.right, `${part}, ${own.x} to ${own.right}, passes the popup, ${box.x} to ${box.right}`);
    }
}

// Runs `body` in an open popup with the text `scale` times its size and the longest list
// setting, and waits for the text to have grown.
async function withLargeText(scale, body) {
    const iface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    const height = () => findActor('kompas-entry').get_preferred_height(-1)[1];
    let normal = 0;
    await withOpenPopup(async () => (normal = height()));
    await withSetting(iface, 'text-scaling-factor', new GLib.Variant('d', scale), () =>
        withSetting(settings(), 'list-rows', new GLib.Variant('u', 20), async () => {
            await withOpenPopup(() => waitFor('the text to grow', () => height() > normal * (scale * 0.8)));
            await withOpenPopup(body);
        }),
    );
}

// With a list longer than the monitor, the popup, the list and the preview pane end above the
// bottom of the work area, and the last row scrolls into view.
export async function assertPopupFits(scale, monitorIndex) {
    await withSnippets(SNIPPETS, () =>
        withLargeText(scale, async (target) => {
            const area = Main.layoutManager.getWorkAreaForMonitor(monitorIndex);
            const bottom = area.y + area.height;
            await searchFor(target, ';', snippetId('fit-0'));
            const scroll = findActor('kompas-results');
            const adjustment = scroll.vadjustment;
            await waitFor('the list to be laid out', () => scroll.has_allocation() && adjustment.upper > adjustment.page_size);
            assertWithin('kompas-box', bottom);
            await withKeyboard(async (keyboard) => {
                tapKey(keyboard, Clutter.KEY_F9);
                const pane = findActor('kompas-preview');
                await waitFor('the pane', () => pane.visible && pane.has_allocation());
                assertWithin('kompas-preview', bottom);
                assertWithin('kompas-box', bottom);
                if (GLib.getenv('KOMPAS_TEST_SCREENSHOTS')) await saveScreenshot(findActor('kompas-box'), `fit-monitor-${monitorIndex}`);
                assertSharedWidth();
                for (let row = 1; row < COUNT; row++) {
                    tapKey(keyboard, Clutter.KEY_Down);
                    await waitFor(`row ${row}`, () => selectedRow() === row);
                }
                const last = findActors('kompas-row')[COUNT - 1];
                const [view, own] = [extents(scroll), extents(last)];
                assert(own.y >= view.y - 0.5 && own.bottom <= view.bottom + 0.5, `the last row, ${own.y} to ${own.bottom}, is out of the list, ${view.y} to ${view.bottom}`);
                assert(childNamed(last, 'kompas-row-name').text === `Zqfit ${COUNT - 1}`, 'the last row is another');
                tapKey(keyboard, Clutter.KEY_F9);
            });
            requirePopup().close();
        }),
    );
}

// Section 5.10: with text twice its size on a 1280 by 800 monitor, the popup still fits.
async function popupFitsLargeText() {
    await assertPopupFits(2, Main.layoutManager.primaryIndex);
}

// Section 5.10: the answer row stands in the list, which fits below the entry with it.
async function popupFitsAnswer() {
    await withLargeText(3, async (target) => {
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        await searchFor(target, '2+2', ANSWER_ID);
        await waitFor('the list to be laid out', () => findActor('kompas-results').has_allocation());
        assertWithin('kompas-box', area.y + area.height);
    });
}

export const fitChecks = [
    ['popup-fits-large-text', popupFitsLargeText],
    ['popup-fits-answer', popupFitsAnswer],
];
