import { describe, expect, it } from 'vitest';

import type { CommandState } from '../src/lib/actions.js';
import {
    type ModuleCalls,
    openModules,
    readState,
    releaseModules,
} from '../src/lib/command-modules.js';

interface Fake extends ModuleCalls {
    readonly calls: string[];
    readonly changed: (() => void)[];
}

function fake(id: string, overrides: Partial<ModuleCalls> = {}): Fake {
    const calls: string[] = [];
    const changed: (() => void)[] = [];
    return {
        id,
        calls,
        changed,
        state: (): CommandState => 'off',
        open(callback) {
            calls.push('open');
            changed.push(callback);
        },
        close() {
            calls.push('close');
        },
        destroy() {
            calls.push('destroy');
        },
        ...overrides,
    };
}

function boom(): never {
    throw new Error('typed kompas text');
}

describe('readState', () => {
    it('returns the state of the module', () => {
        expect(readState(fake('a'), () => undefined)).toBe('off');
    });

    it('returns null for a command that is not to be listed', () => {
        expect(readState(fake('a', { state: () => null }), () => undefined)).toBeNull();
    });

    it('returns null and logs by id when the state throws', () => {
        const lines: string[] = [];
        expect(readState(fake('broken', { state: boom }), (line) => lines.push(line))).toBeNull();
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('broken state failed');
    });

    it('leaves the error message out of the log', () => {
        const lines: string[] = [];
        readState(fake('broken', { state: boom }), (line) => lines.push(line));
        expect(lines.join('')).not.toContain('typed kompas text');
    });
});

describe('openModules', () => {
    it('opens every module', () => {
        const modules = [fake('a'), fake('b')];
        openModules(
            modules,
            () => undefined,
            () => undefined,
        );
        expect(modules.map((module) => module.calls)).toEqual([['open'], ['open']]);
    });

    it('names the module in a change it reports', () => {
        const modules = [fake('a'), fake('b')];
        const seen: string[] = [];
        openModules(
            modules,
            (module) => seen.push(module.id),
            () => undefined,
        );
        modules[1]?.changed[0]?.();
        expect(seen).toEqual(['b']);
    });

    it('opens the later modules when one throws, and logs it by id', () => {
        const lines: string[] = [];
        const modules = [fake('a', { open: boom }), fake('b')];
        openModules(
            modules,
            () => undefined,
            (line) => lines.push(line),
        );
        expect(modules[1]?.calls).toEqual(['open']);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('a open failed');
    });
});

describe('releaseModules', () => {
    it('closes every module', () => {
        const modules = [fake('a'), fake('b')];
        releaseModules(modules, 'close', () => undefined);
        expect(modules.map((module) => module.calls)).toEqual([['close'], ['close']]);
    });

    it('destroys every module', () => {
        const modules = [fake('a'), fake('b')];
        releaseModules(modules, 'destroy', () => undefined);
        expect(modules.map((module) => module.calls)).toEqual([['destroy'], ['destroy']]);
    });

    it('closes the later modules when one throws, and logs it by id', () => {
        const lines: string[] = [];
        const modules = [fake('a', { close: boom }), fake('b')];
        releaseModules(modules, 'close', (line) => lines.push(line));
        expect(modules[1]?.calls).toEqual(['close']);
        expect(lines[0]).toContain('a close failed');
    });

    it('destroys the later modules when one throws, and logs it by id', () => {
        const lines: string[] = [];
        const modules = [fake('a', { destroy: boom }), fake('b')];
        releaseModules(modules, 'destroy', (line) => lines.push(line));
        expect(modules[1]?.calls).toEqual(['destroy']);
        expect(lines[0]).toContain('a destroy failed');
    });
});
