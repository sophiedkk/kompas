/** The five power commands (docs/architecture.md section 10.8). */
export type PowerId = 'lock-screen' | 'suspend' | 'log-out' | 'restart' | 'power-off';

/** What Enter does to your session, which line 2 of a power command says. */
export type PowerNote =
    'locks-right-away' | 'suspends-without-asking' | 'asks-first' | 'without-asking';

// NOTE: CanShutdown in gnome-session/org.gnome.SessionManager.xml (gnome-session tag 51.0): 0
// means unavailable, and CanReboot and CanSuspend use the same values.
const UNAVAILABLE = 0;

/** Whether the answer of a `Can` call lists the command; null is no answer, or a failed call. */
export function canIsListed(availability: number | null): boolean {
    return availability !== null && availability !== UNAVAILABLE;
}

/**
 * Whether a session-ending command asks first. `readPrompt` reads the `logout-prompt` key, and
 * is null when the schema or the key is missing, which counts as asking.
 */
export function asksFirst(readPrompt: (() => boolean) | null): boolean {
    return readPrompt?.() ?? true;
}

/** Line 2 of a power command; `asks` matters only for the three that end the session. */
export function powerNote(id: PowerId, asks: boolean): PowerNote {
    switch (id) {
        case 'lock-screen':
            return 'locks-right-away';
        case 'suspend':
            return 'suspends-without-asking';
        case 'log-out':
        case 'restart':
        case 'power-off':
            return asks ? 'asks-first' : 'without-asking';
    }
}
