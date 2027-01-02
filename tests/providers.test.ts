import { describe, expect, it } from 'vitest';

import {
    chooseProviders,
    iconDataFits,
    isSubsearch,
    orderMetas,
    parseProviderFile,
    type ProviderSettings,
    sameTerms,
    searchTerms,
    shownIds,
    uniqueByObjectPath,
    countBeyond,
    cutHits,
} from '../src/lib/providers.js';

const VALID = [
    '[Shell Search Provider]',
    'DesktopId=org.example.Notes.desktop',
    'BusName=org.example.Notes.SearchProvider',
    'ObjectPath=/org/example/Notes/SearchProvider',
    'Version=2',
].join('\n');

describe('parseProviderFile', () => {
    it('reads a version 2 provider with the defaults', () => {
        expect(parseProviderFile(VALID)).toEqual({
            kind: 'provider',
            provider: {
                desktopId: 'org.example.Notes.desktop',
                busName: 'org.example.Notes.SearchProvider',
                objectPath: '/org/example/Notes/SearchProvider',
                autoStart: true,
                defaultEnabled: true,
            },
        });
    });

    it('reads AutoStart and DefaultDisabled', () => {
        const result = parseProviderFile(`${VALID}\nAutoStart=false\nDefaultDisabled=true`);
        expect(result.kind === 'provider' && result.provider).toMatchObject({
            autoStart: false,
            defaultEnabled: false,
        });
    });

    it('skips a provider that takes the desktop id of Files with another bus name', () => {
        const files = VALID.replace('org.example.Notes.desktop', 'org.gnome.Nautilus.desktop');
        expect(parseProviderFile(files)).toEqual({
            kind: 'skipped',
            reason: 'not the BusName of Files',
        });
        const own = files.replace(
            'BusName=org.example.Notes.SearchProvider',
            'BusName=org.gnome.Nautilus',
        );
        expect(parseProviderFile(own)).toMatchObject({
            kind: 'provider',
            provider: { busName: 'org.gnome.Nautilus' },
        });
    });

    it('skips a version 1 provider, the default version', () => {
        expect(parseProviderFile(VALID.replace('Version=2', 'Version=1'))).toEqual({
            kind: 'skipped',
            reason: 'version 1',
        });
        expect(
            parseProviderFile(VALID.replace('Version=2\n', '').replace('\nVersion=2', '')),
        ).toEqual({
            kind: 'skipped',
            reason: 'version 1',
        });
    });

    it('skips a file without the provider group', () => {
        expect(parseProviderFile('[Desktop Entry]\nName=x')).toEqual({
            kind: 'skipped',
            reason: 'not a search provider',
        });
    });

    it('skips a file GLib would refuse', () => {
        expect(parseProviderFile('not a key file')).toEqual({
            kind: 'skipped',
            reason: 'unreadable',
        });
    });

    it('skips a file missing a required key', () => {
        for (const [key, reason] of [
            ['DesktopId', 'missing DesktopId'],
            ['BusName', 'missing BusName'],
            ['ObjectPath', 'missing ObjectPath'],
        ] as const) {
            const text = VALID.split('\n')
                .filter((line) => !line.startsWith(`${key}=`))
                .join('\n');
            expect(parseProviderFile(text)).toEqual({ kind: 'skipped', reason });
        }
    });
});

describe('uniqueByObjectPath', () => {
    it('keeps the first provider for each object path', () => {
        const providers = [
            { objectPath: '/a', from: 'first' },
            { objectPath: '/b', from: 'first' },
            { objectPath: '/a', from: 'second' },
        ];
        expect(uniqueByObjectPath(providers)).toEqual([providers[0], providers[1]]);
    });
});

describe('chooseProviders', () => {
    const notes = { desktopId: 'notes.desktop', defaultEnabled: true, name: 'Notes' };
    const atlas = { desktopId: 'atlas.desktop', defaultEnabled: true, name: 'Atlas' };
    const weather = { desktopId: 'weather.desktop', defaultEnabled: false, name: 'Weather' };
    const settings: ProviderSettings = {
        disableExternal: false,
        disabled: [],
        enabled: [],
        sortOrder: [],
    };
    const collate = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
    const ids = (list: readonly { desktopId: string }[]): string[] => list.map((p) => p.desktopId);

    it('sorts providers missing from sort-order by name', () => {
        expect(ids(chooseProviders([notes, atlas], settings, collate))).toEqual([
            'atlas.desktop',
            'notes.desktop',
        ]);
    });

    it('puts providers from sort-order first, in that order', () => {
        const ordered = { ...settings, sortOrder: ['notes.desktop'] };
        expect(ids(chooseProviders([atlas, notes], ordered, collate))).toEqual([
            'notes.desktop',
            'atlas.desktop',
        ]);
    });

    it('drops a provider listed in disabled', () => {
        const off = { ...settings, disabled: ['notes.desktop'] };
        expect(ids(chooseProviders([notes, atlas], off, collate))).toEqual(['atlas.desktop']);
    });

    it('keeps a default-disabled provider off unless it is listed in enabled', () => {
        expect(ids(chooseProviders([weather], settings, collate))).toEqual([]);
        expect(
            ids(chooseProviders([weather], { ...settings, enabled: ['weather.desktop'] }, collate)),
        ).toEqual(['weather.desktop']);
    });

    it('returns nothing when external providers are disabled', () => {
        expect(
            chooseProviders([notes, atlas], { ...settings, disableExternal: true }, collate),
        ).toEqual([]);
    });
});

describe('searchTerms and sameTerms', () => {
    it('trims the text and splits it at whitespace', () => {
        expect(searchTerms('  red   apple\tpie ')).toEqual(['red', 'apple', 'pie']);
    });

    it('returns no terms for blank text', () => {
        expect(searchTerms('   ')).toEqual([]);
    });

    it('compares terms by their joined text', () => {
        expect(sameTerms(['a', 'b'], ['a', 'b'])).toBe(true);
        expect(sameTerms(['a', 'b'], ['a'])).toBe(false);
    });
});

describe('isSubsearch', () => {
    it('is true when the new terms extend the previous ones', () => {
        expect(isSubsearch(['app'], ['apple'])).toBe(true);
        expect(isSubsearch(['red'], ['red', 'apple'])).toBe(true);
    });

    it('is false for other terms', () => {
        expect(isSubsearch(['apple'], ['app'])).toBe(false);
        expect(isSubsearch(['red'], ['blue'])).toBe(false);
    });

    it('is false without previous terms', () => {
        expect(isSubsearch([], ['apple'])).toBe(false);
    });
});

describe('shownIds', () => {
    it('keeps every id within the limit', () => {
        expect(shownIds(['a', 'b'], 5)).toEqual(['a', 'b']);
    });

    it('cuts regular ids to the limit', () => {
        expect(shownIds(['a', 'b', 'c', 'd'], 2)).toEqual(['a', 'b']);
    });

    it('keeps special ids within the limit, after the regular ones', () => {
        expect(shownIds(['special:x', 'a', 'b', 'c'], 3)).toEqual(['a', 'b', 'special:x']);
    });
});

describe('orderMetas', () => {
    const meta = (id: string | null, name: string | null) => ({
        id,
        name,
        description: null,
        clipboardText: null,
    });

    it('orders metas by the ids', () => {
        expect(orderMetas(['b', 'a'], [meta('a', 'A'), meta('b', 'B')]).map((m) => m.id)).toEqual([
            'b',
            'a',
        ]);
    });

    it('drops a meta without an id or a name', () => {
        expect(orderMetas(['a', 'b'], [meta('a', null), meta(null, 'B'), meta('b', '')])).toEqual(
            [],
        );
    });

    it('drops an id whose meta did not come back', () => {
        expect(orderMetas(['a', 'gone'], [meta('a', 'A')]).map((m) => m.id)).toEqual(['a']);
    });

    it('keeps the fields of the meta that Kompas does not read', () => {
        const ordered = orderMetas(['a'], [{ ...meta('a', 'A'), icon: 'glyph' }]);
        expect(ordered.map((m) => m.icon)).toEqual(['glyph']);
    });

    it('keeps the first meta for a repeated id', () => {
        expect(
            orderMetas(['a'], [meta('a', 'First'), meta('a', 'Second')]).map((m) => m.name),
        ).toEqual(['First']);
    });
});

describe('iconDataFits', () => {
    // A 2 by 2 RGBA image with 2 bytes of padding after each row.
    const fits = {
        width: 2,
        height: 2,
        rowStride: 10,
        hasAlpha: true,
        bitsPerSample: 8,
        length: 18,
    };

    it('accepts data that fills every row', () => {
        expect(iconDataFits({ ...fits, length: 20 })).toBe(true);
    });

    it('accepts a last row without its padding', () => {
        expect(iconDataFits({ ...fits, length: 18 })).toBe(true);
        expect(iconDataFits({ ...fits, length: 17 })).toBe(false);
    });

    it('counts 3 bytes a pixel without alpha', () => {
        expect(iconDataFits({ ...fits, hasAlpha: false, rowStride: 6, length: 12 })).toBe(true);
        expect(iconDataFits({ ...fits, hasAlpha: false, rowStride: 5, length: 12 })).toBe(false);
    });

    it('refuses a row stride shorter than a row', () => {
        expect(iconDataFits({ ...fits, rowStride: 7 })).toBe(false);
    });

    it('refuses an empty size', () => {
        expect(iconDataFits({ ...fits, width: 0 })).toBe(false);
        expect(iconDataFits({ ...fits, height: -1 })).toBe(false);
    });

    it('refuses other than 8 bits a sample', () => {
        expect(iconDataFits({ ...fits, bitsPerSample: 16 })).toBe(false);
    });
});

describe('countBeyond', () => {
    it('counts the results whose metas were not asked for', () => {
        expect(countBeyond(['a', 'b', 'c', 'd'], ['a', 'b'])).toBe(2);
    });

    it('is zero when every result was asked for', () => {
        expect(countBeyond(['a', 'b'], ['a', 'b'])).toBe(0);
    });
});

describe('cutHits', () => {
    it('says there is more when the extra row exists', () => {
        expect(cutHits([1, 2, 3], 2)).toEqual({ shown: [1, 2], more: 'some' });
    });

    it('says there is no more when the hits fill the card', () => {
        expect(cutHits([1, 2], 2)).toEqual({ shown: [1, 2], more: 0 });
    });
});
