// A result of every card, for checks of the layout (docs/architecture.md section 13.2).

import GLib from 'gi://GLib';

import { ALPHA_TITLE, BETA_TITLE, searchFor, settings, waitForLayout, withOpenPopup, withSetting } from './helpers.js';
import { linkId } from './quick-link-helpers.js';
import { snippetId, withSnippets } from './snippet-helpers.js';
import { requireTestWindows, testWindow, windowCleanup, windowResultId } from './window-helpers.js';

export const LINK = 'https://invented.invalid/kompas';

export const LINK_ID = linkId(LINK);

export const NOTE_ID = snippetId('card-1');

export const links = (entries) => new GLib.Variant('a(sss)', entries);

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
