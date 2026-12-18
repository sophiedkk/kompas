import { describe, expect, it } from 'vitest';

import { extensionSource, listedExtensions, schemasToScan } from '../src/lib/extensions.js';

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

describe('listedExtensions', () => {
    it('reads the uuid, state, schema, path and name of an entry', () => {
        expect(
            listedExtensions({
                'tiles@example.invalid': {
                    uuid: 'tiles@example.invalid',
                    name: 'Example Tiles',
                    state: ACTIVE,
                    path: '/invented/extensions/tiles@example.invalid',
                    'settings-schema': 'org.example.tiles',
                },
            }),
        ).toEqual([
            {
                uuid: 'tiles@example.invalid',
                state: ACTIVE,
                settingsSchema: 'org.example.tiles',
                path: '/invented/extensions/tiles@example.invalid',
                name: 'Example Tiles',
            },
        ]);
    });

    it('feeds schemasToScan, which keeps the active extensions with a schema', () => {
        const listed = listedExtensions({
            'on@example.invalid': { state: ACTIVE, 'settings-schema': 'org.example.on' },
            'off@example.invalid': { state: INACTIVE, 'settings-schema': 'org.example.off' },
        });
        expect(schemasToScan(OWN, listed)).toEqual([
            { uuid: 'on@example.invalid', schema: 'org.example.on' },
        ]);
    });

    it('falls back to the uuid for a missing name and to null for a missing path', () => {
        expect(listedExtensions({ 'bare@example.invalid': { state: ACTIVE } })).toEqual([
            {
                uuid: 'bare@example.invalid',
                state: ACTIVE,
                settingsSchema: undefined,
                path: null,
                name: 'bare@example.invalid',
            },
        ]);
    });

    it('drops a state that is not a number', () => {
        const [entry] = listedExtensions({ 'odd@example.invalid': { state: 'ACTIVE' } });
        expect(entry?.state).toBeUndefined();
    });

    it('returns nothing for a reply that is not a dictionary', () => {
        expect(listedExtensions(undefined)).toEqual([]);
        expect(listedExtensions([['tiles@example.invalid', {}]])).toEqual([]);
        expect(listedExtensions('tiles@example.invalid')).toEqual([]);
    });

    it('skips an entry that is not a dictionary', () => {
        expect(listedExtensions({ 'odd@example.invalid': 'org.example.odd' })).toEqual([]);
    });
});
