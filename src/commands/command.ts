import type Gio from 'gi://Gio';

import type { CommandAction, CommandState, OwnAction } from '../lib/actions.js';
import type { BlockTexts, SwitchTexts } from '../lib/switch-report.js';

export type { BlockTexts };

/**
 * A command that a `CommandSource` lists (docs/architecture.md section 10.1). Each command is
 * a module in its own file, so a new command adds a module and one entry in the list that
 * `extension.ts` hands to the source.
 */
export interface CommandModule {
    /** The fixed name of the command; its result id is `command:<id>` and is stored in the history. */
    readonly id: string;
    /** The translated name the row shows. */
    readonly name: string;
    /** The English name, which matches in every language. */
    readonly englishName: string;
    /** The translated and the English keywords, matched as an app's are. */
    readonly keywords: readonly string[];
    readonly icon: Gio.Icon | null;
    /**
     * What the OSD says after a switch, for a command whose effect you cannot see on screen,
     * or null for no OSD (section 10.1). The OSD waits until `state()` follows.
     */
    readonly texts: SwitchTexts | null;
    /** The action of a command without a state, when it is not `open` (sections 10.8 and 10.12). */
    readonly ownAction?: OwnAction;
    /** The second line of a command with an action of its own. */
    note?(): string;
    /** The texts of the `blocked` state, for a command that a hardware switch can block. */
    readonly block?: BlockTexts;
    /**
     * The state now: `on`, `off` or `blocked`, `none` for a command that only acts, or null when the
     * command is not to be listed, such as a service that is missing (section 10.2).
     */
    state(): CommandState | null;
    /**
     * The popup opened. Connect the signals that move `state()` while it is open, on a tracker
     * of your own, and call `changed` from them. `changed` may fire without a new state; the
     * source compares.
     */
    open(changed: () => void): void;
    /** The popup closed: disconnect the signals of `open`. */
    close(): void;
    /** Runs `action`. It sets the state the action names and never toggles. */
    run(action: CommandAction): void;
    /** Releases everything the module holds; `disable()` calls it. */
    destroy(): void;
}
