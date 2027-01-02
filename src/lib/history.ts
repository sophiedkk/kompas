import { fold } from './match.js';
import { isRecord } from './narrow.js';

/** The `version` field of the history file this code reads and writes. */
export const HISTORY_VERSION = 1;

/** The most entries the history keeps (docs/architecture.md section 8.2). */
export const MAX_ENTRIES = 500;

// NOTE: docs/architecture.md section 8.3: a pick loses half its weight every 14 days.
// No specification governs this: our own design.
const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;

export interface HistoryEntry {
    /** The typed query, folded and trimmed as in docs/architecture.md section 6.1. */
    readonly prefix: string;
    readonly id: string;
    readonly count: number;
    /** Milliseconds since the Unix epoch. */
    readonly lastPick: number;
}

/** Folds and trims a typed query the way history entries store it. */
export function foldQuery(query: string): string {
    return fold(query).trim();
}

/**
 * `count × 0.5^(age / 14 days)`. A pick dated after `now` (a clock set back) counts as
 * made now.
 */
export function entryScore(entry: HistoryEntry, now: number): number {
    const age = Math.max(0, now - entry.lastPick);
    return entry.count * 0.5 ** (age / HALF_LIFE_MS);
}

function keyOf(prefix: string, id: string): string {
    return JSON.stringify([prefix, id]);
}

function toEntry(value: unknown): HistoryEntry | null {
    if (!isRecord(value)) return null;
    const { prefix, id, count, lastPick } = value;
    if (typeof prefix !== 'string' || typeof id !== 'string' || id === '') return null;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) return null;
    if (typeof lastPick !== 'number' || !Number.isFinite(lastPick)) return null;
    return { prefix, id, count, lastPick };
}

/** What a typed prefix led to, in memory (docs/architecture.md section 8). */
export class History {
    readonly #entries = new Map<string, HistoryEntry>();

    /** Reads a history file, or returns null when it is not valid JSON of this version. */
    static parse(text: string): History | null {
        let data: unknown;
        try {
            data = JSON.parse(text);
        } catch {
            return null;
        }
        if (!isRecord(data)) return null;
        const { version, entries } = data;
        if (version !== HISTORY_VERSION || !Array.isArray(entries)) return null;
        const history = new History();
        for (const value of entries) {
            const entry = toEntry(value);
            if (entry === null) return null;
            history.#add(entry);
        }
        return history;
    }

    get size(): number {
        return this.#entries.size;
    }

    serialize(): string {
        return JSON.stringify({ version: HISTORY_VERSION, entries: [...this.#entries.values()] });
    }

    /** Records that `query` led to the result `id` at time `now`. */
    record(query: string, id: string, now: number): void {
        this.#add({ prefix: foldQuery(query), id, count: 1, lastPick: now });
        this.#cap(now);
    }

    /** Adds the entries of `other` to this history, as if its picks were made here too. */
    merge(other: History, now: number): void {
        for (const entry of other.#entries.values()) this.#add(entry);
        this.#cap(now);
    }

    /** Removes every entry of the result `id`, under every prefix (section 8.5). */
    forget(id: string): void {
        for (const [key, entry] of this.#entries) if (entry.id === id) this.#entries.delete(key);
    }

    /**
     * The sum of the scores of the entries for `id` whose prefix starts with the folded
     * `query`, or 0 when none applies (docs/architecture.md section 8.1).
     */
    score(query: string, id: string, now: number): number {
        const folded = foldQuery(query);
        let total = 0;
        for (const entry of this.#entries.values())
            if (entry.id === id && entry.prefix.startsWith(folded)) total += entryScore(entry, now);
        return total;
    }

    /** Every picked result id once, most recent pick first (docs/architecture.md section 8.4). */
    recent(): string[] {
        const last = new Map<string, number>();
        for (const entry of this.#entries.values())
            last.set(entry.id, Math.max(entry.lastPick, last.get(entry.id) ?? -Infinity));
        return [...last.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    }

    #add(entry: HistoryEntry): void {
        const key = keyOf(entry.prefix, entry.id);
        const old = this.#entries.get(key);
        this.#entries.set(
            key,
            old === undefined
                ? entry
                : {
                      ...old,
                      count: old.count + entry.count,
                      lastPick: Math.max(old.lastPick, entry.lastPick),
                  },
        );
    }

    #cap(now: number): void {
        const excess = this.#entries.size - MAX_ENTRIES;
        if (excess <= 0) return;
        const lowest = [...this.#entries.entries()]
            .sort((a, b) => entryScore(a[1], now) - entryScore(b[1], now))
            .slice(0, excess);
        for (const [key] of lowest) this.#entries.delete(key);
    }
}

/**
 * Within each run of neighbouring items of the same group, puts the items with a history
 * score first, highest first; the others keep their order (docs/architecture.md section 8.1).
 */
export function promote<T extends { readonly id: string }>(
    items: readonly T[],
    groupOf: (item: T) => string,
    scoreOf: (item: T) => number,
): T[] {
    const ranked: T[] = [];
    let start = 0;
    while (start < items.length) {
        const first = items[start];
        if (first === undefined) break;
        const group = groupOf(first);
        let end = start + 1;
        while (end < items.length) {
            const item = items[end];
            if (item === undefined || groupOf(item) !== group) break;
            end++;
        }
        const run = items.slice(start, end).map((item) => ({ item, score: scoreOf(item) }));
        // Array.prototype.sort is stable (ECMAScript 2019), so equal scores keep their order.
        run.sort((a, b) => b.score - a.score);
        for (const { item } of run) ranked.push(item);
        start = end;
    }
    return ranked;
}

/** The file the history lives in, as the store sees it. Each method rejects with a safe message. */
export interface HistoryFile {
    /** The file's text, or null when there is no file yet. */
    load(): Promise<string | null>;
    /** Replaces the file with `text`, creating its folder when needed. */
    save(text: string): Promise<void>;
    /** Moves the file aside as `history.json.corrupt`, replacing an older one. */
    setAside(): Promise<void>;
    /** Cancels pending work; no method is called afterwards. */
    close(): void;
}

export interface HistoryLog {
    warn(message: string): void;
    error(message: string): void;
}

type StoreState = 'loading' | 'writable' | 'read-only' | 'closed';

function reason(error: unknown): string {
    return error instanceof Error ? error.message : 'unknown error';
}

/**
 * Keeps the history in memory and in its file (docs/architecture.md section 8.2). Log lines
 * carry error codes and counts, never a prefix or the file's contents.
 */
export class HistoryStore {
    readonly #file: HistoryFile;
    readonly #log: HistoryLog;
    readonly #now: () => number;
    #history = new History();
    #state: StoreState = 'loading';
    #saving: Promise<void> | null = null;
    #dirty = false;
    // The ids forgotten while the file was being read, whose entries in it are left out.
    readonly #forgotten = new Set<string>();

    constructor(file: HistoryFile, log: HistoryLog, now: () => number = Date.now) {
        this.#file = file;
        this.#log = log;
        this.#now = now;
    }

    get history(): History {
        return this.#history;
    }

    /**
     * Reads the file, and resolves to false only when there is none. Never rejects: every
     * failure is logged and handled here.
     */
    async load(): Promise<boolean> {
        let text: string | null;
        try {
            text = await this.#file.load();
        } catch (error: unknown) {
            if (this.#state === 'closed') return true;
            this.#state = 'read-only';
            this.#log.warn(
                `pick history: cannot read the file (${reason(error)}); picks are not saved`,
            );
            return true;
        }
        if (this.#state === 'closed') return true;
        const loaded = text === null ? new History() : History.parse(text);
        if (loaded === null) {
            await this.#setAside();
            return true;
        }
        // NOTE: docs/architecture.md section 8.5: before the merge, so a later pick stays.
        for (const id of this.#forgotten) loaded.forget(id);
        loaded.merge(this.#history, this.#now());
        this.#history = loaded;
        this.#state = 'writable';
        if (this.#dirty) this.#save();
        return text !== null;
    }

    /** Records a pick and saves the file when it may be written. */
    record(query: string, id: string): void {
        if (this.#state === 'closed') return;
        this.#history.record(query, id, this.#now());
        this.#dirty = true;
        if (this.#state === 'writable') this.#save();
    }

    /** Forgets every pick of `id` and saves the file when it may be written (section 8.5). */
    forget(id: string): void {
        if (this.#state === 'closed') return;
        if (this.#state === 'loading') this.#forgotten.add(id);
        this.#history.forget(id);
        this.#dirty = true;
        if (this.#state === 'writable') this.#save();
    }

    /** Resolves once no save is pending; for tests. */
    async settled(): Promise<void> {
        while (this.#saving !== null) await this.#saving;
    }

    close(): void {
        if (this.#state === 'closed') return;
        this.#state = 'closed';
        this.#file.close();
    }

    #isClosed(): boolean {
        return this.#state === 'closed';
    }

    async #setAside(): Promise<void> {
        try {
            await this.#file.setAside();
        } catch (error: unknown) {
            if (this.#state === 'closed') return;
            this.#state = 'read-only';
            this.#log.error(
                `pick history: the file is corrupt and cannot be moved aside (${reason(error)}); picks are not saved`,
            );
            return;
        }
        if (this.#state === 'closed') return;
        this.#log.error(
            'pick history: the file is corrupt or of an unknown version; moved it to history.json.corrupt',
        );
        this.#state = 'writable';
        if (this.#dirty) this.#save();
    }

    #save(): void {
        if (this.#saving !== null) return;
        this.#saving = this.#saveLoop().finally(() => {
            this.#saving = null;
        });
    }

    // One save at a time; picks made during a save are written by the next round.
    async #saveLoop(): Promise<void> {
        while (this.#dirty && this.#state === 'writable') {
            this.#dirty = false;
            try {
                await this.#file.save(this.#history.serialize());
            } catch (error: unknown) {
                // close() may have run during the await, which TypeScript's narrowing misses.
                if (!this.#isClosed())
                    this.#log.warn(`pick history: cannot save the file (${reason(error)})`);
                return;
            }
        }
    }
}
