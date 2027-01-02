import { describe, expect, it } from 'vitest';

import {
    AGE_LIMIT_MS,
    AHEAD_LIMIT_MS,
    NO_REQUEST,
    parseRequestEntry,
    readRequest,
    type RequestEntry,
    toRequestEntry,
} from '../src/lib/prefs-request.js';

const NOW = 1_900_000_000_000;

function entry(time = NOW, kind = 'alias', id = 'one.desktop'): RequestEntry {
    return [kind, id, 'Invented', time];
}

describe('readRequest', () => {
    it('reads a fresh request', () => {
        expect(readRequest(entry(), NOW)).toEqual({
            kind: 'alias',
            id: 'one.desktop',
            name: 'Invented',
            time: NOW,
        });
    });

    it.each([NOW - AGE_LIMIT_MS, NOW + AHEAD_LIMIT_MS])('accepts the time %d', (time) => {
        expect(readRequest(entry(time), NOW)).not.toBeNull();
    });

    it('ignores a request older than the limit', () => {
        expect(readRequest(entry(NOW - AGE_LIMIT_MS - 1), NOW)).toBeNull();
    });

    it('ignores a request from further ahead than a clock drifts', () => {
        expect(readRequest(entry(NOW + AHEAD_LIMIT_MS + 1), NOW)).toBeNull();
    });

    it('reads a request for a hotkey', () => {
        expect(readRequest(entry(NOW, 'hotkey'), NOW)?.kind).toBe('hotkey');
        expect(readRequest(entry(NOW, 'script'), NOW)?.kind).toBe('script');
    });

    it('reads a request for the list of keys, which names no result', () => {
        expect(readRequest(entry(NOW, 'keys', ''), NOW)?.kind).toBe('keys');
    });

    it('ignores an old request for the list of keys', () => {
        expect(readRequest(entry(NOW - AGE_LIMIT_MS - 1, 'keys', ''), NOW)).toBeNull();
    });

    it('ignores an unknown kind', () => {
        expect(readRequest(entry(NOW, 'invented'), NOW)).toBeNull();
    });

    it('ignores a request without a result id', () => {
        expect(readRequest(entry(NOW, 'alias', ''), NOW)).toBeNull();
    });

    it('ignores the empty value', () => {
        expect(readRequest(NO_REQUEST, NOW)).toBeNull();
    });
});

describe('the setting', () => {
    it('stores a request as kind, result id, name and time', () => {
        const request = readRequest(entry(), NOW);
        expect(request && toRequestEntry(request)).toEqual(entry());
    });

    it('is read as it is', () => {
        expect(parseRequestEntry(entry())).toEqual(entry());
    });

    it.each([null, ['alias'], ['alias', 'a', 'b', '1'], [1, 'a', 'b', 1]])(
        'refuses the value %j',
        (value) => {
            expect(() => parseRequestEntry(value)).toThrow('not three texts and a time');
        },
    );
});
