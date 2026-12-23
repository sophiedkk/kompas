import { describe, expect, it } from 'vitest';

import { emptyList, parseEmptyState, RECENT_LIMIT, resolveIds } from '../src/lib/empty-state.js';

const KNOWN = new Map([
    ['org.example.Tea.desktop', 'Tea'],
    ['org.example.Kettle.desktop', 'Kettle'],
    ['org.example.Mug.desktop', 'Mug'],
    ['org.example.Spoon.desktop', 'Spoon'],
    ['org.example.Saucer.desktop', 'Saucer'],
    ['org.example.Teapot.desktop', 'Teapot'],
    ['window:41', 'Open window'],
    ['provider:org.example.Notes.desktop:note-7', 'Provider result'],
]);

function resolve(id: string): string | null {
    return KNOWN.get(id) ?? null;
}

describe('parseEmptyState', () => {
    it('keeps each value of the schema enum', () => {
        expect(parseEmptyState('recent')).toBe('recent');
        expect(parseEmptyState('nothing')).toBe('nothing');
        expect(parseEmptyState('favourites')).toBe('favourites');
    });

    it('falls back to recent for a value outside the enum', () => {
        expect(parseEmptyState('favorites')).toBe('recent');
    });
});

describe('resolveIds', () => {
    it('keeps the order of the ids', () => {
        expect(resolveIds(['org.example.Mug.desktop', 'org.example.Tea.desktop'], resolve)).toEqual(
            ['Mug', 'Tea'],
        );
    });

    it('drops an id that resolves to null', () => {
        expect(
            resolveIds(['org.example.Unknown.desktop', 'org.example.Tea.desktop'], resolve),
        ).toEqual(['Tea']);
    });

    it('lists a repeated id once', () => {
        expect(
            resolveIds(
                ['org.example.Tea.desktop', 'org.example.Mug.desktop', 'org.example.Tea.desktop'],
                resolve,
            ),
        ).toEqual(['Tea', 'Mug']);
    });

    it('stops at the limit', () => {
        expect(
            resolveIds(['org.example.Tea.desktop', 'org.example.Mug.desktop'], resolve, 1),
        ).toEqual(['Tea']);
    });
});

// The recent picks as the engine lists them: the ids of `emptyList`, resolved and cut.
function recentItems<T>(recentIds: readonly string[], resolveId: (id: string) => T | null): T[] {
    const { ids, limit } = emptyList(
        'recent',
        () => recentIds,
        () => [],
    );
    return resolveIds(ids, resolveId, limit);
}

describe('recentItems', () => {
    it('leaves out provider results even when they resolve', () => {
        expect(
            recentItems(
                ['provider:org.example.Notes.desktop:note-7', 'org.example.Tea.desktop'],
                resolve,
            ),
        ).toEqual(['Tea']);
    });

    it('leaves out a window that closed and keeps one that is open', () => {
        expect(recentItems(['window:40', 'window:41'], resolve)).toEqual(['Open window']);
    });

    it('leaves out an id no source knows', () => {
        expect(recentItems(['org.example.Removed.desktop'], resolve)).toEqual([]);
    });

    it('shows fewer than five when fewer resolve', () => {
        expect(
            recentItems(['org.example.Tea.desktop', 'org.example.Mug.desktop'], resolve),
        ).toEqual(['Tea', 'Mug']);
    });

    it('lists a repeated pick once', () => {
        expect(
            recentItems(['org.example.Tea.desktop', 'org.example.Tea.desktop'], resolve),
        ).toEqual(['Tea']);
    });

    it('shows the five newest that resolve, skipping the ones that do not', () => {
        const ids = [
            'org.example.Tea.desktop',
            'window:40',
            'org.example.Kettle.desktop',
            'provider:org.example.Notes.desktop:note-7',
            'org.example.Mug.desktop',
            'org.example.Spoon.desktop',
            'org.example.Saucer.desktop',
            'org.example.Teapot.desktop',
        ];
        const items = recentItems(ids, resolve);
        expect(items).toHaveLength(RECENT_LIMIT);
        expect(items).toEqual(['Tea', 'Kettle', 'Mug', 'Spoon', 'Saucer']);
    });
});

describe('emptyList', () => {
    const recent = (): string[] => [
        'org.example.Tea.desktop',
        'provider:org.example.Notes.desktop:note-7',
        'window:41',
    ];
    const favourites = (): string[] => ['org.example.Kettle.desktop', 'org.example.Mug.desktop'];

    it('lists the recent picks without provider ids, at most 5 that resolve', () => {
        expect(emptyList('recent', recent, favourites)).toEqual({
            ids: ['org.example.Tea.desktop', 'window:41'],
            limit: RECENT_LIMIT,
        });
    });

    it('lists the favourites with no limit', () => {
        expect(emptyList('favourites', recent, favourites)).toEqual({
            ids: ['org.example.Kettle.desktop', 'org.example.Mug.desktop'],
            limit: Infinity,
        });
    });

    it('lists nothing for nothing', () => {
        expect(emptyList('nothing', recent, favourites).ids).toEqual([]);
    });

    it('reads only the list its state needs', () => {
        const reads: string[] = [];
        emptyList(
            'favourites',
            () => {
                reads.push('recent');
                return [];
            },
            () => {
                reads.push('favourites');
                return [];
            },
        );
        expect(reads).toEqual(['favourites']);
    });
});
