// Who gets the notification of the first run, and which text (docs/architecture.md section 4.8).
import { describeThrown, type Report } from './contain.js';

/** Who reads the notification: somebody new, or somebody who used the old default shortcut. */
export type Reader = 'new' | 'returning';

/** The three texts of the notification. */
export type WelcomeText = 'open' | 'shared' | 'choose';

/** `shortcut` is the name of the shortcut that works, or null when none does. */
export function welcomeText(shortcut: string | null, shared: boolean): WelcomeText {
    if (shortcut === null) return 'choose';
    return shared ? 'shared' : 'open';
}

export interface FirstRunHost {
    /** Whether the key `welcome-shown` is set. */
    shown(): boolean;
    /** Whether any key of the schema has a value of its own. */
    changed(): boolean;
    /** Whether the user chose a shortcut, so the default does not count. */
    ownShortcut(): boolean;
    /** Sets `welcome-shown`, and returns false when the key cannot be written. */
    remember(): boolean;
    show(reader: Reader): void;
}

/** Decides once whether to show the notification; `cancel()` stops a pending decision. */
export class FirstRun {
    #cancelled = false;

    cancel(): void {
        this.#cancelled = true;
    }

    /** `hadFile` settles when the read of the pick history ends. Never rejects. */
    async decide(hadFile: Promise<boolean>, host: FirstRunHost, report: Report): Promise<void> {
        try {
            const existed = await hadFile;
            if (this.#cancelled || host.shown()) return;
            // Read first: remember() gives a key a value of its own.
            const returning = existed || host.changed();
            // The key is set before the notification shows, so it never shows twice.
            if (!host.remember()) {
                report('first run: cannot record it, so no notification');
                return;
            }
            if (!returning) host.show('new');
            else if (!host.ownShortcut()) host.show('returning');
        } catch (error: unknown) {
            report(`first run failed: ${describeThrown(error)}`);
        }
    }
}
