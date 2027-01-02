import { describe, expect, it } from 'vitest';

import { type BooleanStore, switchState, writeSwitch } from '../src/lib/setting-switch.js';

// Invented keys: one that is on while true, and one that is on while false.
const LAMP = { key: 'lamp-enabled', onWhen: true };
const HUSH = { key: 'show-chimes', onWhen: false };

class Store implements BooleanStore {
    readonly written: [string, boolean][] = [];
    value = false;
    writable = true;
    accepts = true;

    isWritable(): boolean {
        return this.writable;
    }

    getBoolean(): boolean {
        return this.value;
    }

    setBoolean(key: string, value: boolean): boolean {
        if (!this.accepts) return false;
        this.written.push([key, value]);
        this.value = value;
        return true;
    }
}

function storeWith(changes: Partial<Pick<Store, 'value' | 'writable' | 'accepts'>>): Store {
    return Object.assign(new Store(), changes);
}

describe('switchState', () => {
    it('is on while the key holds the value that counts as on', () => {
        expect(switchState(storeWith({ value: true }), LAMP, true)).toBe('on');
        expect(switchState(storeWith({ value: false }), HUSH, true)).toBe('on');
    });

    it('is off while the key holds the other value', () => {
        expect(switchState(storeWith({ value: false }), LAMP, true)).toBe('off');
        expect(switchState(storeWith({ value: true }), HUSH, true)).toBe('off');
    });

    it('is not listed without the schema', () => {
        expect(switchState(null, LAMP, true)).toBeNull();
    });

    it('is not listed while the key is locked', () => {
        expect(switchState(storeWith({ writable: false }), LAMP, true)).toBeNull();
    });

    it('is not listed where the hardware cannot do it', () => {
        expect(switchState(storeWith({ value: true }), LAMP, false)).toBeNull();
    });
});

describe('writeSwitch', () => {
    it('writes the value that counts as on to turn on, and the other to turn off', () => {
        const store = new Store();
        writeSwitch(store, HUSH, 'turn-on');
        writeSwitch(store, HUSH, 'turn-off');
        expect(store.written).toEqual([
            ['show-chimes', false],
            ['show-chimes', true],
        ]);
    });

    it('fails without the schema', () => {
        expect(writeSwitch(null, LAMP, 'turn-on')).toBe(false);
    });

    it('fails and writes nothing while the key is locked', () => {
        const store = storeWith({ writable: false });
        expect(writeSwitch(store, LAMP, 'turn-on')).toBe(false);
        expect(store.written).toEqual([]);
    });

    it('fails when the write is refused', () => {
        expect(writeSwitch(storeWith({ accepts: false }), LAMP, 'turn-on')).toBe(false);
    });
});
