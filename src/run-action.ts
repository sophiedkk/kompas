import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { ActionId, ForgetAction } from './lib/actions.js';
import { contained, loggableId } from './lib/contain.js';
import { error } from './lib/log.js';
import type { PasteBack, PasteSession } from './paste-back.js';
import type { CardSearch, ResultItem } from './result.js';

/** What an action needs beside the result: the paste back and the popup to close first. */
export interface Activation {
    readonly paster: Pick<PasteBack, 'paste' | 'end'>;
    readonly session: PasteSession | null;
    readonly close: () => void;
}

/** Closes the popup and runs `action` of `item` (docs/architecture.md sections 5.5 and 7.2). */
export function runAction(
    item: ResultItem,
    action: Exclude<ActionId, ForgetAction>,
    activation: Activation,
): void {
    const { paster, session, close } = activation;
    // NOTE: docs/architecture.md section 5.5: closing first lets the activated
    // window keep the focus that popModal would otherwise restore.
    close();
    let unused = session;
    // NOTE: docs/architecture.md section 4.7: a throwing activate() is logged here, so it
    // never reaches the shell's key or button handling; the popup is already closed.
    contained(
        `activating ${loggableId(item.id)}`,
        () => {
            item.activate(action, {
                pasteBack(content, options): void {
                    const taken = unused;
                    unused = null;
                    paster.paste(taken, content, options);
                },
            });
        },
        undefined,
        error,
    );
    // A session that pasted nothing sent no key, so its device goes at once.
    paster.end(unused);
    // NOTE: docs/architecture.md section 7.1: activateWindow in js/ui/main.js (tag 51.2)
    // hides the overview too; hide() returns at once when it is not shown.
    Main.overview.hide();
}

// NOTE: docs/architecture.md section 5.6: Ctrl+, and Ctrl+? go the way the preferences
// command goes: the popup closes, the window is asked for and the overview hides.
/** Closes `popup` and opens Kompas's preferences with `show`, on the list of keys when `keys`. */
export function openPreferences(
    popup: { close(): void },
    show: (keys: boolean) => void,
    keys: boolean,
): void {
    popup.close();
    contained(
        'opening the preferences',
        () => {
            show(keys);
        },
        undefined,
        error,
    );
    Main.overview.hide();
}

// NOTE: docs/architecture.md section 5.11: the popup closes, the call is made and the overview
// hides, as for an action (section 7.1). No result was picked, so nothing is recorded.
/** Closes the popup and opens the app behind a card's heading with its search. */
export function openSearch(search: CardSearch, close: () => void): void {
    close();
    contained(
        'opening a search',
        () => {
            search.launch(search.terms);
        },
        undefined,
        error,
    );
    Main.overview.hide();
}
