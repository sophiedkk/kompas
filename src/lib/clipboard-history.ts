import { fold } from './match.js';

// The rules and the list of the clipboard history (docs/architecture.md section 10.11). The
// type of a PNG's bytes is a parameter, so this module needs no GNOME import.

// NOTE: docs/architecture.md section 10.11 sets these limits. No specification governs them:
// our own design.
export const MAX_ITEMS = 50;
export const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
export const TEXT_LIMIT_BYTES = 1024 * 1024;
export const IMAGE_LIMIT_BYTES = 10 * 1024 * 1024;
export const MAX_PIXELS = 50_000_000;
export const SEARCHED_CHARACTERS = 10_000;

export const IMAGE_TYPE = 'image/png';
// NOTE: docs/architecture.md section 10.11: the first offered of these is read.
const READ_TYPES = ['text/plain;charset=utf-8', 'UTF8_STRING', 'text/plain', IMAGE_TYPE];
// NOTE: docs/architecture.md section 10.11: KeePassXC, Firefox and Chromium add this type to a
// secret, and no freedesktop specification defines one.
const SECRET_TYPE = 'x-kde-passwordManagerHint';

/** A copy as it is kept: a text, or a PNG with its size. */
export type ClipContent<Png> =
    | { readonly kind: 'text'; readonly text: string }
    | {
          readonly kind: 'image';
          readonly png: Png;
          readonly width: number;
          readonly height: number;
      };

/** An item of the history; its id is `clip:` and a counter. */
export type ClipItem<Png> = ClipContent<Png> & {
    readonly id: string;
    /** The size of the copy as it was read, which counts towards `MAX_TOTAL_BYTES`. */
    readonly bytes: number;
    /** When it was last copied, as `now` of the history gives it. */
    readonly copiedAt: number;
    /** The folded start of a text, which a search looks through; empty for an image. */
    readonly search: string;
};

export interface HistoryParts<Png> {
    /** Whether two PNGs hold the same bytes. */
    readonly samePng: (a: Png, b: Png) => boolean;
    /** The time now, in milliseconds. */
    readonly now: () => number;
}

/** True when the offered types say that the copy is a secret. */
export function isSecret(types: readonly string[]): boolean {
    return types.includes(SECRET_TYPE);
}

/** The one type to read of the offered ones, or null when none is kept. */
export function chooseType(types: readonly string[]): string | null {
    return READ_TYPES.find((type) => types.includes(type)) ?? null;
}

/** True for a text that is empty or only white space, which is not kept. */
export function isBlank(text: string): boolean {
    return text.trim() === '';
}

// NOTE: st_clipboard_set_text (src/st/st-clipboard.c, GNOME Shell 51.2) measures the text with
// strlen, so a paste of it would end at its first NUL.
/** True for a text with a NUL byte, which is not kept. */
export function holdsNul(text: string): boolean {
    return text.includes('\0');
}

export interface PngSize {
    readonly width: number;
    readonly height: number;
}

// NOTE: PNG (https://www.w3.org/TR/png-3/#5DataRep): the signature, then the IHDR chunk of 13
// bytes, which starts with the width and the height and ends before its CRC at byte 33.
const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82];
const PNG_HEADER_BYTES = 33;

/** The size a PNG's header gives, or null when the header is invalid or gives too many pixels. */
export function pngSize(png: Uint8Array): PngSize | null {
    if (png.length < PNG_HEADER_BYTES) return null;
    if (!PNG_START.every((byte, index) => png[index] === byte)) return null;
    const view = new DataView(png.buffer, png.byteOffset, PNG_HEADER_BYTES);
    const width = view.getUint32(PNG_START.length);
    const height = view.getUint32(PNG_START.length + 4);
    const pixels = width * height;
    return pixels > 0 && pixels <= MAX_PIXELS ? { width, height } : null;
}

/** Which of the shell's extension settings keep an extension on. */
export interface ExtensionSwitches {
    readonly enabled: readonly string[];
    readonly disabled: readonly string[];
    readonly allDisabled: boolean;
}

/** True when the settings turned the extension off, unlike a screen lock, which changes none. */
export function isTurnedOff(switches: ExtensionSwitches, uuid: string): boolean {
    const { enabled, disabled, allDisabled } = switches;
    return allDisabled || disabled.includes(uuid) || !enabled.includes(uuid);
}

function searchText(text: string): string {
    // Twice as many code units hold at least that many characters.
    const start = Array.from(text.slice(0, 2 * SEARCHED_CHARACTERS));
    return fold(start.slice(0, SEARCHED_CHARACTERS).join(''));
}

/**
 * The copies Kompas keeps, the newest first, and whether recording is paused. It lives as long
 * as the `Extension` object, so it survives a screen lock.
 */
export class ClipboardHistory<Png> {
    readonly #parts: HistoryParts<Png>;
    readonly #listeners = new Set<() => void>();
    #items: readonly ClipItem<Png>[] = [];
    #paused = false;
    #counter = 0;

    constructor(parts: HistoryParts<Png>) {
        this.#parts = parts;
    }

    get items(): readonly ClipItem<Png>[] {
        return this.#items;
    }

    get paused(): boolean {
        return this.#paused;
    }

    set paused(paused: boolean) {
        if (paused === this.#paused) return;
        this.#paused = paused;
        this.#changed();
    }

    /** Puts a copy at the top. A copy equal to an item moves that item, which keeps its id. */
    add(content: ClipContent<Png>, bytes: number): void {
        const known = this.#items.find((item) => this.#same(item, content));
        const item: ClipItem<Png> = {
            ...content,
            id: known?.id ?? `clip:${String((this.#counter += 1))}`,
            bytes,
            copiedAt: this.#parts.now(),
            search: content.kind === 'text' ? searchText(content.text) : '',
        };
        this.#items = this.#within([item, ...this.#items.filter((other) => other !== known)]);
        this.#changed();
    }

    /** Moves the used item to the top and returns it, or null when it is gone. */
    use(id: string): ClipItem<Png> | null {
        const item = this.#items.find((candidate) => candidate.id === id);
        if (item === undefined) return null;
        if (this.#items[0] !== item) {
            this.#items = [item, ...this.#items.filter((other) => other !== item)];
            this.#changed();
        }
        return item;
    }

    remove(id: string): void {
        const left = this.#items.filter((item) => item.id !== id);
        if (left.length === this.#items.length) return;
        this.#items = left;
        this.#changed();
    }

    /** Drops every item and keeps the pause. */
    clear(): void {
        if (this.#items.length === 0) return;
        this.#items = [];
        this.#changed();
    }

    /** Drops every item and ends the pause. */
    reset(): void {
        this.clear();
        this.paused = false;
    }

    /** `listener` runs after each change; the returned function ends that. */
    subscribe(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => {
            this.#listeners.delete(listener);
        };
    }

    #same(item: ClipItem<Png>, content: ClipContent<Png>): boolean {
        if (item.kind === 'text') return content.kind === 'text' && item.text === content.text;
        return content.kind === 'image' && this.#parts.samePng(item.png, content.png);
    }

    // The newest items within both limits.
    #within(items: readonly ClipItem<Png>[]): readonly ClipItem<Png>[] {
        let total = 0;
        const end = items.findIndex((item) => (total += item.bytes) > MAX_TOTAL_BYTES);
        return items.slice(0, Math.min(MAX_ITEMS, end === -1 ? items.length : end));
    }

    #changed(): void {
        for (const listener of this.#listeners) listener();
    }
}
