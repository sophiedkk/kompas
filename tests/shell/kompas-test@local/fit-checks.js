// Checks that the popup fits on its monitor (docs/architecture.md section 5.10). Every name and
// text here is invented.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { ANSWER_ID } from './fake-calculator.js';
import { findActor, searchFor, waitFor } from './helpers.js';
import { assertPopupFits, assertWithin, withLargeText } from './layout-helpers.js';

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
