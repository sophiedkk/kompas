import { describe, expect, it } from 'vitest';

import { type AirplaneProperties, airplaneState } from '../src/lib/airplane.js';

// docs/architecture.md section 10.2.
const OFF: AirplaneProperties = {
    hasAirplaneMode: true,
    shouldShow: true,
    airplaneMode: false,
    hardwareBlocked: false,
};

function state(changed: Partial<AirplaneProperties>) {
    return airplaneState({ ...OFF, ...changed });
}

describe('airplaneState', () => {
    it('is off when AirplaneMode is false', () => {
        expect(state({})).toBe('off');
    });

    it('is on when AirplaneMode is true', () => {
        expect(state({ airplaneMode: true })).toBe('on');
    });

    it('is blocked, not on, when a hardware switch forces it on', () => {
        expect(state({ airplaneMode: true, hardwareBlocked: true })).toBe('blocked');
    });

    it('is blocked, not off, when a hardware switch is reported before AirplaneMode', () => {
        expect(state({ hardwareBlocked: true })).toBe('blocked');
    });

    it('is not listed without airplane mode', () => {
        expect(state({ hasAirplaneMode: false })).toBeNull();
    });

    it('is not listed when the machine should not show it', () => {
        expect(state({ shouldShow: false })).toBeNull();
    });

    it.each(['hasAirplaneMode', 'shouldShow', 'airplaneMode', 'hardwareBlocked'] as const)(
        'is not listed when %s is missing or mistyped',
        (property) => {
            expect(state({ [property]: null })).toBeNull();
        },
    );
});
