import { afterEach, describe, expect, it, vi } from 'vitest';

import { error, logLine, warn } from '../src/lib/log.js';

afterEach(() => {
    vi.restoreAllMocks();
});

describe('logLine', () => {
    it('prefixes the message with the extension name', () => {
        expect(logLine('enabled')).toBe('[Kompas] enabled');
    });
});

describe('warn', () => {
    it('logs the prefixed message at warning level only', () => {
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        warn('slow start');
        expect(warning).toHaveBeenCalledExactlyOnceWith('[Kompas] slow start');
        expect(failure).not.toHaveBeenCalled();
    });
});

describe('error', () => {
    it('logs the prefixed message at error level only', () => {
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        error('load failed');
        expect(failure).toHaveBeenCalledExactlyOnceWith('[Kompas] load failed');
        expect(warning).not.toHaveBeenCalled();
    });
});
