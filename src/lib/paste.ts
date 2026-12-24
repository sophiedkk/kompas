/** A key of the paste keystroke; the adapter maps each to a keysym. */
export type PasteKey = 'control' | 'shift' | 'v';

/** A modifier the seat state shows (docs/architecture.md section 7.2). */
export type Modifier = 'control' | 'shift';

/** One key event, and the modifier state to wait for after it, if any. */
export interface PasteStep {
    readonly key: PasteKey;
    readonly pressed: boolean;
    /** Wait until this modifier shows (after a press) or clears (after a release). */
    readonly wait: Modifier | null;
}

// NOTE: the Desktop Entry Specification, "Recognized desktop entry keys": Categories is a
// list of strings separated by semicolons; TerminalEmulator is in the Desktop Menu
// Specification's additional category registry.
const TERMINAL_CATEGORY = 'TerminalEmulator';

/** True when a desktop file's `Categories` value lists `TerminalEmulator`. */
export function isTerminal(categories: string | null): boolean {
    if (categories === null) return false;
    return categories.split(';').some((category) => category.trim() === TERMINAL_CATEGORY);
}

/**
 * The key events of a paste, in order (docs/architecture.md section 7.2, step 5): Ctrl+V,
 * or Ctrl+Shift+V for a terminal. Each modifier is waited for, and `v` is the lowercase
 * keysym, so Mutter presses no Shift of its own.
 */
export function pasteSteps(terminal: boolean): readonly PasteStep[] {
    const press = (key: PasteKey, wait: Modifier | null): PasteStep => ({
        key,
        pressed: true,
        wait,
    });
    const release = (key: PasteKey, wait: Modifier | null): PasteStep => ({
        key,
        pressed: false,
        wait,
    });
    if (!terminal)
        return [
            press('control', 'control'),
            press('v', null),
            release('v', null),
            release('control', 'control'),
        ];
    return [
        press('control', 'control'),
        press('shift', 'shift'),
        press('v', null),
        release('v', null),
        release('shift', 'shift'),
        release('control', 'control'),
    ];
}

/** The shell side of a paste: the focus wait, the virtual keyboard and the seat state. */
export interface PasteIo {
    /** Resolves true once the stored window has the focus, false at the time limit. */
    waitForFocus(): Promise<boolean>;
    /** Asked right before each key press; a release of a held key is always sent. */
    mayPress?(): boolean;
    send(key: PasteKey, pressed: boolean): void;
    /** Resolves true once `modifier` is down (or up), false at the time limit. */
    waitForModifier(modifier: Modifier, down: boolean): Promise<boolean>;
}

/** How a paste ended. */
export type PasteOutcome =
    | { readonly kind: 'pasted' }
    | { readonly kind: 'no-device' }
    | { readonly kind: 'no-window' }
    | { readonly kind: 'no-keyboard' }
    | { readonly kind: 'no-focus' }
    /** A copied image and a terminal, which takes no image (docs/architecture.md section 10.12). */
    | { readonly kind: 'image-terminal' }
    | { readonly kind: 'stuck'; readonly modifier: Modifier; readonly down: boolean }
    /** A hotkey's keys, or another modifier, stayed down (docs/architecture.md section 10.10). */
    | { readonly kind: 'modifiers-held'; readonly limitMs: number }
    /** `mayPress` refused; `sent` is true when keys of the device may still be queued. */
    | { readonly kind: 'wrong-mode'; readonly sent: boolean };

/**
 * Waits for the focus, then sends `steps`. When the focus does not come back, it sends
 * nothing. When a modifier wait runs out, or a press is refused, it releases every key still
 * pressed, without waiting, and stops.
 */
export async function sendPaste(steps: readonly PasteStep[], io: PasteIo): Promise<PasteOutcome> {
    if (!(await io.waitForFocus())) return { kind: 'no-focus' };
    const pressed: PasteKey[] = [];
    const releaseAll = (): void => {
        for (const key of pressed.reverse()) io.send(key, false);
    };
    for (const [index, step] of steps.entries()) {
        if (step.pressed && io.mayPress?.() === false) {
            releaseAll();
            return { kind: 'wrong-mode', sent: index > 0 };
        }
        io.send(step.key, step.pressed);
        const at = pressed.lastIndexOf(step.key);
        if (step.pressed) pressed.push(step.key);
        else if (at !== -1) pressed.splice(at, 1);
        if (step.wait === null) continue;
        if (await io.waitForModifier(step.wait, step.pressed)) continue;
        releaseAll();
        return { kind: 'stuck', modifier: step.wait, down: step.pressed };
    }
    return { kind: 'pasted' };
}

/**
 * True when the virtual keyboard may be disposed now. After a wait ran out, a key event of
 * the device may still be queued, and disposing it then crashes Mutter 51.2
 * (docs/architecture.md section 7.2), so it is kept until `disable()`.
 */
export function mayDispose(outcome: PasteOutcome): boolean {
    return outcome.kind !== 'stuck' && !(outcome.kind === 'wrong-mode' && outcome.sent);
}

/**
 * True for the fallbacks of docs/architecture.md sections 7.2 and 10.10, which paste nothing
 * and leave the text on the clipboard, so Kompas says so on screen. A paste shows nothing, and so
 * does a paste a modifier wait stopped.
 */
export function showsCopiedMessage(outcome: PasteOutcome): boolean {
    switch (outcome.kind) {
        case 'no-device':
        case 'no-window':
        case 'no-keyboard':
        case 'no-focus':
        case 'image-terminal':
        case 'modifiers-held':
        case 'wrong-mode':
            return true;
        case 'pasted':
        case 'stuck':
            return false;
    }
}

/** The log line for a paste that sent no keys or stopped, or null for a paste. Names no text. */
export function describeOutcome(outcome: PasteOutcome, limitMs: number): string | null {
    switch (outcome.kind) {
        case 'pasted':
            return null;
        case 'no-device':
            return 'paste back: no virtual keyboard; the text stays on the clipboard';
        case 'no-window':
            return 'paste back: no window had the focus; the text stays on the clipboard';
        case 'no-keyboard':
            return 'paste back: the seat had no keyboard of its own; the text stays on the clipboard';
        case 'no-focus':
            return `paste back: the window did not get the focus back within ${String(limitMs)} ms; the text stays on the clipboard`;
        case 'image-terminal':
            return 'paste back: a terminal takes no image; it stays on the clipboard';
        case 'modifiers-held':
            return `paste back: a modifier key stayed down, or the overview stayed open, for ${String(outcome.limitMs)} ms; the text stays on the clipboard`;
        case 'wrong-mode':
            return 'paste back: the shell left its normal mode; the text stays on the clipboard';
        case 'stuck':
            return `paste back: ${outcome.modifier === 'control' ? 'Ctrl' : 'Shift'} did not ${outcome.down ? 'show' : 'clear'} in the seat state within ${String(limitMs)} ms; the virtual keyboard is kept until disable`;
    }
}
