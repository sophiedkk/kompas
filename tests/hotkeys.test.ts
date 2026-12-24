import { describe, expect, it } from 'vitest';

import {
    changeHotkeys,
    freeSlot,
    holderOf,
    type Hotkey,
    hotkeyOf,
    type OwnKeys,
    ownSlot,
    parseHotkeyEntries,
    readHotkeys,
    restoreHotkey,
    staleSlots,
    toHotkeyEntry,
} from '../src/lib/hotkeys.js';
import { HOTKEY_SLOTS, TOGGLE_KEY } from '../src/lib/settings.js';

function slot(number: number): string {
    return `kompas-hotkey-${String(number)}`;
}

function hotkey(number: number, id = `invented-${String(number)}.desktop`): Hotkey {
    return { slot: slot(number), id, name: `Invented ${String(number)}` };
}

const ALL_TEN = HOTKEY_SLOTS.map((_slot, index) => hotkey(index + 1));

function keys(held: Record<string, string[]> = {}, toggle = ['<Super>slash']): OwnKeys {
    return { toggle, slot: (key) => held[key] ?? [] };
}

describe('the hotkey setting', () => {
    it('has ten slots', () => {
        expect(HOTKEY_SLOTS).toHaveLength(10);
        expect(HOTKEY_SLOTS.at(-1)).toBe('kompas-hotkey-10');
    });

    it('round-trips an entry as slot, id and name', () => {
        expect(parseHotkeyEntries([toHotkeyEntry(hotkey(2))])).toEqual([hotkey(2)]);
    });

    it.each([null, [['a', 'b']], [['a', 'b', 3]], ['text']])('refuses %j', (value) => {
        expect(() => parseHotkeyEntries(value)).toThrow('the hotkeys are not a list');
    });

    it.each([
        ['an unknown slot', [{ ...hotkey(1), slot: 'kompas-hotkey-11' }]],
        ['an empty id', [{ ...hotkey(1), id: '' }]],
    ])('skips %s', (_what, entries) => {
        expect(readHotkeys(entries)).toEqual({ hotkeys: [], skipped: 1 });
    });

    it('skips a second hotkey of one slot and of one result', () => {
        const entries = [hotkey(1), hotkey(1, 'other.desktop'), hotkey(2, 'invented-1.desktop')];
        expect(readHotkeys(entries)).toEqual({ hotkeys: [hotkey(1)], skipped: 2 });
    });
});

describe('slots', () => {
    it('gives the first slot no hotkey uses', () => {
        expect(freeSlot([hotkey(1), hotkey(3)])).toBe(slot(2));
    });

    it('gives none with all ten in use', () => {
        expect(freeSlot(ALL_TEN)).toBeNull();
    });

    it('finds the entry Kompas uses, else any, for a result', () => {
        const broken = { ...hotkey(1), slot: 'nowhere' };
        expect(hotkeyOf([broken, hotkey(2, 'invented-1.desktop')], 'invented-1.desktop')).toEqual(
            hotkey(2, 'invented-1.desktop'),
        );
        expect(hotkeyOf([broken], 'invented-1.desktop')).toEqual(broken);
        expect(hotkeyOf([], 'invented-1.desktop')).toBeNull();
    });

    it('owns its slot only when Kompas uses the entry', () => {
        const duplicate = hotkey(1, 'other.desktop');
        expect(ownSlot([hotkey(1), duplicate], hotkey(1))).toBe(slot(1));
        expect(ownSlot([hotkey(1), duplicate], duplicate)).toBeNull();
    });
});

describe('changeHotkeys', () => {
    it('adds a hotkey at the end', () => {
        expect(changeHotkeys([hotkey(1)], null, hotkey(2))).toEqual([hotkey(1), hotkey(2)]);
    });

    it('keeps one hotkey for a result and for a slot', () => {
        const next = hotkey(3, 'invented-1.desktop');
        expect(changeHotkeys([hotkey(1), hotkey(3)], null, next)).toEqual([next]);
    });

    it('removes a hotkey', () => {
        expect(changeHotkeys([hotkey(1), hotkey(2)], hotkey(1), null)).toEqual([hotkey(2)]);
    });
});

describe('holderOf', () => {
    const entries = [hotkey(1), hotkey(2)];
    const held = keys({ [slot(2)]: ['<Ctrl>j'], [slot(5)]: ['<Ctrl>k'] });

    it('names the toggle, however the keys are spelled', () => {
        expect(holderOf('<Mod4>slash', held, entries, slot(1))).toEqual({ kind: 'toggle' });
    });

    it('does not ask the toggle while the toggle is set', () => {
        expect(holderOf('<Super>slash', held, entries, TOGGLE_KEY)).toBeNull();
    });

    it('names another hotkey', () => {
        expect(holderOf('<Primary>j', held, entries, slot(1))).toEqual({
            kind: 'hotkey',
            hotkey: hotkey(2),
        });
    });

    it('does not name the slot being set', () => {
        expect(holderOf('<Control>j', held, entries, slot(2))).toBeNull();
    });

    it('does not count a slot without a hotkey, which a save empties', () => {
        expect(holderOf('<Control>k', held, entries, null)).toBeNull();
        expect(staleSlots('<Control>k', held, entries)).toEqual([slot(5)]);
        expect(staleSlots('<Control>j', held, entries)).toEqual([]);
    });

    it('names no holder for text that is no accelerator', () => {
        expect(holderOf('nonsense <', held, entries, null)).toBeNull();
        expect(staleSlots('nonsense <', held, entries)).toEqual([]);
    });
});

describe('restoreHotkey', () => {
    const removed = hotkey(1);

    it('gives the hotkey its slot and keys back', () => {
        expect(restoreHotkey([], removed, ['<Ctrl>j'], keys())).toEqual({
            kind: 'restore',
            hotkey: removed,
            keys: ['<Ctrl>j'],
        });
    });

    it('takes another free slot when its own is in use', () => {
        const plan = restoreHotkey([hotkey(1, 'other.desktop')], removed, ['<Ctrl>j'], keys());
        expect(plan).toEqual({
            kind: 'restore',
            hotkey: { ...removed, slot: slot(2) },
            keys: ['<Ctrl>j'],
        });
    });

    it.each([
        ['the toggle', keys({}, ['<Ctrl>j'])],
        ['another hotkey', keys({ [slot(3)]: ['<Ctrl>j'] })],
    ])('drops the keys that %s holds now', (_who, held) => {
        const plan = restoreHotkey([hotkey(3)], removed, ['<Ctrl>j'], held);
        expect(plan).toEqual({ kind: 'restore', hotkey: removed, keys: [] });
    });

    it('leaves the newer hotkey of the same result', () => {
        const newer = hotkey(4, removed.id);
        expect(restoreHotkey([newer], removed, [], keys())).toEqual({ kind: 'replaced' });
    });

    it('fails with all ten in use', () => {
        const others = ALL_TEN.map((entry) => ({ ...entry, id: `other-${entry.slot}` }));
        expect(restoreHotkey(others, removed, [], keys())).toEqual({ kind: 'full' });
    });
});
