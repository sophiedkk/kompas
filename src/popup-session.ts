import type Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type { ActionId, ForgetAction } from './lib/actions.js';
import { contained } from './lib/contain.js';
import { error } from './lib/log.js';
import type { PasteBack, PasteSession } from './paste-back.js';
import type { ResultItem } from './result.js';
import { runAction } from './run-action.js';

// NOTE: pushModal pops a grab itself when its actor is destroyed, and popModal
// throws on a popped grab (js/ui/main.js, tag 51.2).
export function popIfHeld(grab: Clutter.Grab): void {
    if (Main.modalActorFocusStack.some((record) => record.grab === grab)) Main.popModal(grab);
}

/** The paste session of one opening of the popup, and the actions that can use it. */
export class PopupSession {
    readonly #paster: PasteBack;
    #session: PasteSession | null = null;

    constructor(paster: PasteBack) {
        this.#paster = paster;
    }

    /** Stores the focus window before the popup takes the grab (section 7.2, step 1). */
    begin(): void {
        this.#session = this.#paster.begin();
    }

    /** The popup closed: a session that pasted nothing ends. */
    end(): void {
        this.#paster.end(this.#take());
    }

    /** Closes the popup and runs `action`, which can paste with this session. */
    run(item: ResultItem, action: Exclude<ActionId, ForgetAction>, close: () => void): void {
        // NOTE: docs/architecture.md section 7.2: taking the session keeps close() from
        // disposing the virtual keyboard a paste needs; end() disposes it when nothing pasted.
        runAction(item, action, { paster: this.#paster, session: this.#take(), close });
    }

    #take(): PasteSession | null {
        const session = this.#session;
        this.#session = null;
        return session;
    }
}

/** Removes a clipboard item, which the popup runs itself and stays open (section 10.12). */
export function removeClip(item: ResultItem): void {
    contained(
        'removing a clipboard item',
        () => {
            item.activate('remove-clip', { pasteBack: () => undefined });
        },
        undefined,
        error,
    );
}
