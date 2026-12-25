import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    type Hotkey,
    type OwnKeys,
    parseHotkeyEntries,
    staleSlots,
    toHotkeyEntry,
} from './lib/hotkeys.js';
import { HOTKEYS_KEY, TOGGLE_KEY } from './lib/settings.js';

// The hotkey settings as the preferences read and write them (docs/architecture.md section
// 10.10). Only a slot of HOTKEY_SLOTS may reach the settings, which abort on an unknown key.

export function readStoredHotkeys(settings: Gio.Settings): Hotkey[] {
    const value: unknown = settings.get_value(HOTKEYS_KEY).deepUnpack();
    return parseHotkeyEntries(value);
}

export function writeHotkeys(settings: Gio.Settings, hotkeys: readonly Hotkey[]): void {
    const variant = new GLib.Variant('a(sss)', hotkeys.map(toHotkeyEntry));
    settings.set_value(HOTKEYS_KEY, variant);
}

export function ownKeys(settings: Gio.Settings): OwnKeys {
    return {
        toggle: settings.get_strv(TOGGLE_KEY),
        slot: (key) => settings.get_strv(key),
    };
}

/** Empties the slots that hold `accelerator` without a hotkey. */
export function emptyStale(
    settings: Gio.Settings,
    accelerator: string,
    hotkeys: readonly Hotkey[],
): void {
    for (const slot of staleSlots(accelerator, ownKeys(settings), hotkeys))
        settings.set_strv(slot, []);
}
