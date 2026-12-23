import { describe, expect, it } from 'vitest';

import { type WifiProperties, wifiState } from '../src/lib/wifi.js';

// docs/architecture.md section 10.2.
const ON: WifiProperties = {
    networkingEnabled: true,
    radioFlags: 1,
    wirelessEnabled: true,
    hardwareEnabled: true,
};

function state(changed: Partial<WifiProperties>) {
    return wifiState({ ...ON, ...changed });
}

describe('wifiState', () => {
    it('is on when the property is true', () => {
        expect(state({})).toBe('on');
    });

    it('is off when the property is false', () => {
        expect(state({ wirelessEnabled: false })).toBe('off');
    });

    it('is blocked, not off, when the hardware switch is off', () => {
        expect(state({ wirelessEnabled: false, hardwareEnabled: false })).toBe('blocked');
    });

    it('is blocked, not on, when the hardware switch is off', () => {
        expect(state({ hardwareEnabled: false })).toBe('blocked');
    });

    it('is not listed with networking off', () => {
        expect(state({ networkingEnabled: false })).toBeNull();
    });

    it('is not listed without the Wi-Fi bit', () => {
        expect(state({ radioFlags: 2 })).toBeNull();
        expect(state({ radioFlags: 0 })).toBeNull();
    });

    it('is listed with the Wi-Fi bit beside others', () => {
        expect(state({ radioFlags: 3 })).toBe('on');
    });

    // The helper reads a property that is missing or has another type as null.
    it.each(['networkingEnabled', 'radioFlags', 'wirelessEnabled', 'hardwareEnabled'] as const)(
        'is not listed when %s is missing or wrongly typed',
        (property) => {
            expect(state({ [property]: null })).toBeNull();
        },
    );
});
