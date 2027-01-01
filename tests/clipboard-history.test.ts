import { describe, expect, it } from 'vitest';

import { actionsFor, recordsPick } from '../src/lib/actions.js';
import {
    chooseType,
    holdsNul,
    ClipboardHistory,
    isBlank,
    isSecret,
    isTurnedOff,
    MAX_ITEMS,
    MAX_PIXELS,
    MAX_TOTAL_BYTES,
    pngSize,
    SEARCHED_CHARACTERS,
} from '../src/lib/clipboard-history.js';

const UUID = 'invented@example.invalid';

function history(): ClipboardHistory<string> {
    let time = 0;
    return new ClipboardHistory<string>({ samePng: (a, b) => a === b, now: () => (time += 1) });
}

function text(value: string) {
    return { kind: 'text' as const, text: value };
}

function image(png: string) {
    return { kind: 'image' as const, png, width: 2, height: 3 };
}

function texts(of: ClipboardHistory<string>): string[] {
    return of.items.map((item) => (item.kind === 'text' ? item.text : `png ${item.png}`));
}

function header(width: number, height: number): Uint8Array {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
}

describe('ClipboardHistory', () => {
    it('keeps the newest first', () => {
        const kept = history();
        kept.add(text('one'), 3);
        kept.add(image('a'), 10);
        kept.add(text('two'), 3);
        expect(texts(kept)).toEqual(['two', 'png a', 'one']);
    });

    it('gives each item an id of its own', () => {
        const kept = history();
        kept.add(text('one'), 3);
        kept.add(text('two'), 3);
        expect(kept.items.map((item) => item.id)).toEqual(['clip:2', 'clip:1']);
    });

    it('moves an equal text to the top with its id and a new time', () => {
        const kept = history();
        kept.add(text('one'), 3);
        kept.add(text('two'), 3);
        kept.add(text('one'), 3);
        expect(texts(kept)).toEqual(['one', 'two']);
        expect(kept.items[0]).toMatchObject({ id: 'clip:1', copiedAt: 3 });
    });

    it('moves an equal image to the top', () => {
        const kept = history();
        kept.add(image('a'), 5);
        kept.add(image('b'), 5);
        kept.add(image('a'), 5);
        expect(texts(kept)).toEqual(['png a', 'png b']);
    });

    it('keeps a text apart from an image', () => {
        const kept = history();
        kept.add(image('a'), 1);
        kept.add(text('a'), 1);
        expect(kept.items).toHaveLength(2);
    });

    it('drops the oldest over the number of items', () => {
        const kept = history();
        for (let number = 0; number <= MAX_ITEMS; number++) kept.add(text(String(number)), 1);
        expect(kept.items).toHaveLength(MAX_ITEMS);
        expect(texts(kept).at(-1)).toBe('1');
    });

    it('drops the oldest over the total size', () => {
        const kept = history();
        const third = MAX_TOTAL_BYTES / 3;
        for (const png of ['a', 'b', 'c']) kept.add(image(png), third);
        expect(kept.items).toHaveLength(3);
        kept.add(image('d'), 1);
        expect(texts(kept)).toEqual(['png d', 'png c', 'png b']);
    });

    it('folds the first characters of a text for a search', () => {
        const kept = history();
        kept.add(text(`Café ${'x'.repeat(SEARCHED_CHARACTERS)} tail`), 1);
        const search = kept.items[0]?.search ?? '';
        expect(search.startsWith('cafe x')).toBe(true);
        expect(search).not.toContain('tail');
    });

    it('counts a surrogate pair as one searched character', () => {
        const kept = history();
        kept.add(text('\u{1F600}'.repeat(SEARCHED_CHARACTERS + 1)), 1);
        expect(Array.from(kept.items[0]?.search ?? '')).toHaveLength(SEARCHED_CHARACTERS);
    });

    it('moves a used item to the top', () => {
        const kept = history();
        kept.add(text('one'), 3);
        kept.add(text('two'), 3);
        expect(kept.use('clip:1')).toMatchObject({ text: 'one', copiedAt: 1 });
        expect(texts(kept)).toEqual(['one', 'two']);
    });

    it('answers null for a used item that is gone', () => {
        expect(history().use('clip:9')).toBeNull();
    });

    it('removes one item', () => {
        const kept = history();
        kept.add(text('one'), 3);
        kept.add(text('two'), 3);
        kept.remove('clip:1');
        expect(texts(kept)).toEqual(['two']);
    });

    it('clears the items and keeps the pause', () => {
        const kept = history();
        kept.paused = true;
        kept.add(text('one'), 3);
        kept.clear();
        expect(kept.items).toHaveLength(0);
        expect(kept.paused).toBe(true);
    });

    it('ends the pause on reset', () => {
        const kept = history();
        kept.paused = true;
        kept.reset();
        expect(kept.paused).toBe(false);
    });

    it('tells a subscriber of each change and of nothing else', () => {
        const kept = history();
        let changes = 0;
        const end = kept.subscribe(() => (changes += 1));
        kept.add(text('one'), 3);
        kept.add(text('two'), 3);
        kept.use('clip:1');
        kept.use('clip:1');
        kept.remove('clip:9');
        kept.remove('clip:2');
        kept.paused = true;
        kept.paused = true;
        kept.clear();
        kept.clear();
        expect(changes).toBe(6);
        end();
        kept.add(text('three'), 5);
        expect(changes).toBe(6);
    });
});

describe('the offered types', () => {
    it('reads the preferred text type first', () => {
        const types = ['image/png', 'text/plain', 'UTF8_STRING', 'text/plain;charset=utf-8'];
        expect(chooseType(types)).toBe('text/plain;charset=utf-8');
        expect(chooseType(types.slice(0, 3))).toBe('UTF8_STRING');
        expect(chooseType(types.slice(0, 2))).toBe('text/plain');
        expect(chooseType(types.slice(0, 1))).toBe('image/png');
    });

    it('keeps no other type', () => {
        expect(chooseType(['image/jpeg', 'text/html', 'text/uri-list'])).toBeNull();
    });

    it('sees the mark of a secret', () => {
        expect(isSecret(['text/plain', 'x-kde-passwordManagerHint'])).toBe(true);
        expect(isSecret(['text/plain'])).toBe(false);
    });
});

describe('isBlank', () => {
    it.each(['', '   ', ' \n\t '])('refuses %j', (value) => {
        expect(isBlank(value)).toBe(true);
    });

    it('accepts a text with a character', () => {
        expect(isBlank('  a ')).toBe(false);
    });
});

describe('pngSize', () => {
    it('reads the width and the height', () => {
        expect(pngSize(header(640, 480))).toEqual({ width: 640, height: 480 });
    });

    it('accepts the most pixels and refuses one more', () => {
        expect(pngSize(header(MAX_PIXELS, 1))).not.toBeNull();
        expect(pngSize(header(MAX_PIXELS + 1, 1))).toBeNull();
    });

    it.each([
        [0, 4],
        [4, 0],
        [0xffffffff, 0xffffffff],
    ])('refuses %i by %i', (width, height) => {
        expect(pngSize(header(width, height))).toBeNull();
    });

    it('refuses a header that is cut off', () => {
        expect(pngSize(header(1, 1).subarray(0, 32))).toBeNull();
    });

    it.each([
        ['signature', 0],
        ['length of IHDR', 11],
        ['name of IHDR', 12],
    ])('refuses a wrong %s', (_name, index) => {
        const bytes = header(1, 1);
        bytes[index] = 1;
        expect(pngSize(bytes)).toBeNull();
    });
});

describe('isTurnedOff', () => {
    const on = { enabled: [UUID], disabled: [], allDisabled: false };

    it('is false while the settings keep the extension on, as during a screen lock', () => {
        expect(isTurnedOff(on, UUID)).toBe(false);
    });

    it.each([
        ['it left enabled-extensions', { ...on, enabled: [] }],
        ['it is in disabled-extensions', { ...on, disabled: [UUID] }],
        ['user extensions are off', { ...on, allDisabled: true }],
    ])('is true when %s', (_name, switches) => {
        expect(isTurnedOff(switches, UUID)).toBe(true);
    });
});

describe('Clear Clipboard History', () => {
    it('offers its own action first', () => {
        const actions = actionsFor({ kind: 'command', state: 'none', ownAction: 'clear-clips' });
        expect(actions).toEqual(['clear-clips', 'set-alias', 'set-hotkey', 'toggle-preview']);
    });

    it('is never recorded', () => {
        expect(recordsPick('clear-clips')).toBe(false);
    });
});

describe('holdsNul', () => {
    it.each(['\0', 'invented\0text', 'invented\0'])('finds the NUL in %j', (text) => {
        expect(holdsNul(text)).toBe(true);
    });

    it.each(['', 'invented text', '0 \\0'])('finds none in %j', (text) => {
        expect(holdsNul(text)).toBe(false);
    });
});
