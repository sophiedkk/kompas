import type { CommandState, SwitchAction } from './actions.js';

/** A boolean GSettings key that a command switches, and the value that counts as on. */
export interface SwitchKey {
    readonly key: string;
    readonly onWhen: boolean;
}

/** The part of a `Gio.Settings` such a command reads and writes through. */
export interface BooleanStore {
    isWritable(key: string): boolean;
    getBoolean(key: string): boolean;
    setBoolean(key: string, value: boolean): boolean;
}

// NOTE: docs/architecture.md section 10.17: a missing schema (a null store), a locked key and
// missing hardware leave the command out. Leaving out a locked key is our own design.
/** The state of the command, or null when it is not to be listed. */
export function switchState(
    store: BooleanStore | null,
    target: SwitchKey,
    supported: boolean,
): CommandState | null {
    if (store === null || !supported || !store.isWritable(target.key)) return null;
    return store.getBoolean(target.key) === target.onWhen ? 'on' : 'off';
}

/**
 * Writes the value `action` asks for, whatever the key holds now, so it never turns a state
 * around. Returns false when there is nothing to write to or the write is refused.
 */
export function writeSwitch(
    store: BooleanStore | null,
    target: SwitchKey,
    action: SwitchAction,
): boolean {
    if (!store?.isWritable(target.key)) return false;
    return store.setBoolean(target.key, action === 'turn-on' ? target.onWhen : !target.onWhen);
}
