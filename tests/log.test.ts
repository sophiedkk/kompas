import { describe, expect, it } from 'vitest';

import { logLine } from '../src/lib/log.js';

describe('logLine', () => {
    it('prefixes the message with the extension name', () => {
        expect(logLine('enabled')).toBe('[Kompas] enabled');
    });
});
