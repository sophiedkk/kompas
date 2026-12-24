import { normalizeAccelerator } from './accelerator.js';
import { changeList } from './list-change.js';
import { HOTKEY_SLOTS, TOGGLE_KEY } from './settings.js';

/** The hotkey of one result: the slot key that holds its keys, and the result's name. */
export interface Hotkey {
    readonly slot: string;
    readonly id: string;
    readonly name: string;
}

/** A hotkey as the setting stores it, `(slot key, result id, name)`. */
export type HotkeyEntry = [slot: string, id: string, name: string];

/** The hotkeys of the setting that hold the rules, and how many do not. */
export interface ReadHotkeys {
    readonly hotkeys: readonly Hotkey[];
    readonly skipped: number;
}

/** The accelerators of the keys Kompas binds, as the settings hold them. */
export interface OwnKeys {
    readonly toggle: readonly string[];
    /** The accelerators of one of the ten slot keys. */
    slot(key: string): readonly string[];
}

/** Who else in Kompas holds an accelerator. */
export type Holder =
    { readonly kind: 'toggle' } | { readonly kind: 'hotkey'; readonly hotkey: Hotkey };

/** How Undo of a removed hotkey goes. */
export type Restore =
    /** The result has a new hotkey meanwhile, which stays. */
    | { readonly kind: 'replaced' }
    | { readonly kind: 'full' }
    /** `keys` is empty when another binding of Kompas holds them now. */
    | { readonly kind: 'restore'; readonly hotkey: Hotkey; readonly keys: readonly string[] };

function isEntry(value: unknown): value is HotkeyEntry {
    return (
        Array.isArray(value) &&
        value.length === 3 &&
        value.every((field) => typeof field === 'string')
    );
}

/** Narrows the unpacked `a(sss)` value of the setting. */
export function parseHotkeyEntries(value: unknown): Hotkey[] {
    if (!Array.isArray(value) || !value.every(isEntry))
        throw new Error('the hotkeys are not a list of three texts each');
    return value.map(([slot, id, name]) => ({ slot, id, name }));
}

export function toHotkeyEntry({ slot, id, name }: Hotkey): HotkeyEntry {
    return [slot, id, name];
}

// NOTE: docs/architecture.md section 10.10: a slot and a result have at most one hotkey.
/** Keeps the hotkeys that hold the rules, in their order. */
export function readHotkeys(entries: readonly Hotkey[]): ReadHotkeys {
    const hotkeys: Hotkey[] = [];
    for (const entry of entries) {
        const taken = hotkeys.some((other) => other.slot === entry.slot || other.id === entry.id);
        if (HOTKEY_SLOTS.includes(entry.slot) && entry.id !== '' && !taken) hotkeys.push(entry);
    }
    return { hotkeys, skipped: entries.length - hotkeys.length };
}

/** The entry the preferences change for the result `id`: the one Kompas uses, else any. */
export function hotkeyOf(entries: readonly Hotkey[], id: string): Hotkey | null {
    const used = readHotkeys(entries).hotkeys.find((entry) => entry.id === id);
    return used ?? entries.find((entry) => entry.id === id) ?? null;
}

/** The first slot no hotkey uses, or null when all are in use. */
export function freeSlot(entries: readonly Hotkey[]): string | null {
    const used = new Set(readHotkeys(entries).hotkeys.map((entry) => entry.slot));
    return HOTKEY_SLOTS.find((slot) => !used.has(slot)) ?? null;
}

export function sameHotkey(a: Hotkey, b: Hotkey): boolean {
    return a.slot === b.slot && a.id === b.id && a.name === b.name;
}

/**
 * The list after a change, as `changeList` makes it. A saved hotkey is the only one of its
 * result and of its slot.
 */
export function changeHotkeys(
    entries: readonly Hotkey[],
    original: Hotkey | null,
    next: Hotkey | null,
): Hotkey[] {
    const changed = changeList(entries, original, next, sameHotkey);
    if (next === null) return changed;
    return changed.filter(
        (entry) => entry === next || (entry.id !== next.id && entry.slot !== next.slot),
    );
}

/**
 * The slot whose keys a removal of `hotkey` empties, or null when it holds none of its own,
 * as a skipped entry does.
 */
export function ownSlot(entries: readonly Hotkey[], hotkey: Hotkey): string | null {
    const used = readHotkeys(entries).hotkeys.some((entry) => sameHotkey(entry, hotkey));
    return used ? hotkey.slot : null;
}

function holds(accelerators: readonly string[], wanted: string): boolean {
    return accelerators.some((accelerator) => normalizeAccelerator(accelerator) === wanted);
}

/**
 * Who of the toggle and the hotkeys, `except` the slot being set, holds `accelerator`
 * (docs/architecture.md section 10.10). `except` is `kompas-toggle` when the toggle is being set.
 */
export function holderOf(
    accelerator: string,
    keys: OwnKeys,
    entries: readonly Hotkey[],
    except: string | null,
): Holder | null {
    const wanted = normalizeAccelerator(accelerator);
    if (wanted === null) return null;
    if (except !== TOGGLE_KEY && holds(keys.toggle, wanted)) return { kind: 'toggle' };
    const hotkey = readHotkeys(entries).hotkeys.find(
        (entry) => entry.slot !== except && holds(keys.slot(entry.slot), wanted),
    );
    return hotkey === undefined ? null : { kind: 'hotkey', hotkey };
}

// No specification governs this: our own design. A slot without a hotkey keeps its keys only
// after an edit from outside, and no row of the preferences could free them.
/** The slots without a hotkey that hold `accelerator`, which a save empties. */
export function staleSlots(
    accelerator: string,
    keys: OwnKeys,
    entries: readonly Hotkey[],
): string[] {
    const wanted = normalizeAccelerator(accelerator);
    if (wanted === null) return [];
    const used = new Set(readHotkeys(entries).hotkeys.map((entry) => entry.slot));
    return HOTKEY_SLOTS.filter((slot) => !used.has(slot) && holds(keys.slot(slot), wanted));
}

/**
 * How `removed` comes back with `accelerators`: in its slot, or another free one when that is
 * taken, and without the keys that the toggle or another hotkey holds by now.
 */
export function restoreHotkey(
    entries: readonly Hotkey[],
    removed: Hotkey,
    accelerators: readonly string[],
    keys: OwnKeys,
): Restore {
    const { hotkeys } = readHotkeys(entries);
    if (hotkeys.some((entry) => entry.id === removed.id)) return { kind: 'replaced' };
    const taken = hotkeys.some((entry) => entry.slot === removed.slot);
    const slot = taken ? freeSlot(entries) : removed.slot;
    if (slot === null) return { kind: 'full' };
    const free = accelerators.every(
        (accelerator) => holderOf(accelerator, keys, entries, slot) === null,
    );
    return { kind: 'restore', hotkey: { ...removed, slot }, keys: free ? accelerators : [] };
}
