import { describe, expect, it } from 'vitest';

import { extensionSource, schemasToScan } from '../src/lib/extensions.js';

const OWN = 'launcher@example.invalid';
const ACTIVE = 1;
const INACTIVE = 2;

describe('schemasToScan', () => {
    it('returns the schema of an active extension', () => {
        expect(
            schemasToScan(OWN, [
                {
                    uuid: 'tiles@example.invalid',
                    state: ACTIVE,
                    settingsSchema: 'org.example.tiles',
                },
            ]),
        ).toEqual([{ uuid: 'tiles@example.invalid', schema: 'org.example.tiles' }]);
    });

    it('skips its own extension', () => {
        expect(
            schemasToScan(OWN, [{ uuid: OWN, state: ACTIVE, settingsSchema: 'org.example.own' }]),
        ).toEqual([]);
    });

    it('skips an extension that is not active', () => {
        expect(
            schemasToScan(OWN, [
                { uuid: 'off@example.invalid', state: INACTIVE, settingsSchema: 'org.example.off' },
                {
                    uuid: 'new@example.invalid',
                    state: undefined,
                    settingsSchema: 'org.example.new',
                },
            ]),
        ).toEqual([]);
    });

    it('skips an extension without a settings schema name', () => {
        expect(
            schemasToScan(OWN, [
                { uuid: 'bare@example.invalid', state: ACTIVE, settingsSchema: undefined },
                { uuid: 'empty@example.invalid', state: ACTIVE, settingsSchema: '' },
                { uuid: 'odd@example.invalid', state: ACTIVE, settingsSchema: ['org.example.odd'] },
            ]),
        ).toEqual([]);
    });

    it('keeps the order of the entries', () => {
        expect(
            schemasToScan(OWN, [
                { uuid: 'b@example.invalid', state: ACTIVE, settingsSchema: 'org.example.b' },
                { uuid: 'a@example.invalid', state: ACTIVE, settingsSchema: 'org.example.a' },
            ]).map(({ uuid }) => uuid),
        ).toEqual(['b@example.invalid', 'a@example.invalid']);
    });
});

describe('extensionSource', () => {
    it('names the extension by its uuid', () => {
        expect(extensionSource('tiles@example.invalid')).toBe('extension tiles@example.invalid');
    });
});
