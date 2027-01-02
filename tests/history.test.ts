import { describe, expect, it } from 'vitest';

import {
    entryScore,
    foldQuery,
    History,
    HISTORY_VERSION,
    type HistoryFile,
    HistoryStore,
    MAX_ENTRIES,
    promote,
} from '../src/lib/history.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2031, 4, 6, 9, 30);

function historyFile(entries: unknown[], version: unknown = HISTORY_VERSION): string {
    return JSON.stringify({ version, entries });
}

describe('foldQuery', () => {
    it('lowercases, strips accents and trims', () => {
        expect(foldQuery('  Café ')).toBe('cafe');
    });
});

describe('entryScore', () => {
    const entry = { prefix: 'te', id: 'org.example.Tea.desktop', count: 4, lastPick: NOW };

    it('weighs a pick made now fully', () => {
        expect(entryScore(entry, NOW)).toBe(4);
    });

    it('halves the weight after 14 days', () => {
        expect(entryScore(entry, NOW + 14 * DAY)).toBeCloseTo(2, 10);
    });

    it('quarters the weight after 4 weeks', () => {
        expect(entryScore(entry, NOW + 28 * DAY)).toBeCloseTo(1, 10);
    });

    it('counts a pick dated in the future as made now', () => {
        expect(entryScore(entry, NOW - DAY)).toBe(4);
    });
});

describe('History.score', () => {
    it('is 0 for a result never picked', () => {
        expect(new History().score('te', 'org.example.Tea.desktop', NOW)).toBe(0);
    });

    it('is higher for a result picked more often', () => {
        const history = new History();
        history.record('te', 'org.example.Tea.desktop', NOW);
        history.record('te', 'org.example.Tea.desktop', NOW);
        history.record('te', 'org.example.Text.desktop', NOW);
        expect(history.score('te', 'org.example.Tea.desktop', NOW)).toBeGreaterThan(
            history.score('te', 'org.example.Text.desktop', NOW),
        );
    });

    it('is higher for a result picked more recently', () => {
        const history = new History();
        history.record('te', 'org.example.Tea.desktop', NOW - 10 * DAY);
        history.record('te', 'org.example.Text.desktop', NOW - DAY);
        expect(history.score('te', 'org.example.Text.desktop', NOW)).toBeGreaterThan(
            history.score('te', 'org.example.Tea.desktop', NOW),
        );
    });

    it('applies an entry whose prefix starts with the query', () => {
        const history = new History();
        history.record('tea', 'org.example.Tea.desktop', NOW);
        expect(history.score('te', 'org.example.Tea.desktop', NOW)).toBe(1);
    });

    it('ignores an entry whose prefix does not start with the query', () => {
        const history = new History();
        history.record('te', 'org.example.Tea.desktop', NOW);
        expect(history.score('tea', 'org.example.Tea.desktop', NOW)).toBe(0);
    });

    it('folds the query before it compares', () => {
        const history = new History();
        history.record('Thé', 'org.example.Tea.desktop', NOW);
        expect(history.score(' THE', 'org.example.Tea.desktop', NOW)).toBe(1);
    });

    it('adds the entries of every prefix that applies', () => {
        const history = new History();
        history.record('tea', 'org.example.Tea.desktop', NOW);
        history.record('teapot', 'org.example.Tea.desktop', NOW);
        expect(history.score('te', 'org.example.Tea.desktop', NOW)).toBe(2);
    });
});

describe('History.record', () => {
    it('keeps one entry per prefix and result', () => {
        const history = new History();
        history.record('te', 'org.example.Tea.desktop', NOW - DAY);
        history.record('te', 'org.example.Tea.desktop', NOW);
        expect(history.size).toBe(1);
    });

    it('drops the lowest scored entry beyond the cap', () => {
        const history = new History();
        history.record('old', 'org.example.Old.desktop', NOW - 60 * DAY);
        for (let index = 0; index < MAX_ENTRIES; index++)
            history.record(`q${String(index)}`, `org.example.App${String(index)}.desktop`, NOW);
        expect(history.size).toBe(MAX_ENTRIES);
        expect(history.score('old', 'org.example.Old.desktop', NOW)).toBe(0);
    });
});

describe('History.serialize', () => {
    it('stores only the prefix, the result id, the count and the last pick time', () => {
        const history = new History();
        history.record('  Tea Pot ', 'org.example.Tea.desktop', NOW);
        expect(JSON.parse(history.serialize())).toEqual({
            version: HISTORY_VERSION,
            entries: [
                { prefix: 'tea pot', id: 'org.example.Tea.desktop', count: 1, lastPick: NOW },
            ],
        });
    });

    it('round-trips through parse', () => {
        const history = new History();
        history.record('te', 'org.example.Tea.desktop', NOW);
        history.record('te', 'org.example.Tea.desktop', NOW);
        const parsed = History.parse(history.serialize());
        expect(parsed?.score('te', 'org.example.Tea.desktop', NOW)).toBe(2);
    });
});

describe('History.parse', () => {
    it('reads an empty history', () => {
        expect(History.parse(historyFile([]))?.size).toBe(0);
    });

    it('rejects text that is not JSON', () => {
        expect(History.parse('{"version": 1, "entries": [')).toBeNull();
    });

    it('rejects an unknown version', () => {
        expect(History.parse(historyFile([], 2))).toBeNull();
    });

    it('rejects a file without an entries array', () => {
        expect(History.parse(JSON.stringify({ version: HISTORY_VERSION }))).toBeNull();
    });

    it('rejects a top level that is not an object', () => {
        expect(History.parse('[]')).toBeNull();
    });

    it('rejects an entry without a result id', () => {
        expect(History.parse(historyFile([{ prefix: 'te', count: 1, lastPick: NOW }]))).toBeNull();
    });

    it('rejects an entry with a count below 1', () => {
        const entry = { prefix: 'te', id: 'org.example.Tea.desktop', count: 0, lastPick: NOW };
        expect(History.parse(historyFile([entry]))).toBeNull();
    });

    it('rejects an entry with a non-numeric pick time', () => {
        const entry = { prefix: 'te', id: 'org.example.Tea.desktop', count: 1, lastPick: 'May' };
        expect(History.parse(historyFile([entry]))).toBeNull();
    });

    it('adds up duplicate entries', () => {
        const entry = { prefix: 'te', id: 'org.example.Tea.desktop', count: 2, lastPick: NOW };
        const history = History.parse(historyFile([entry, entry]));
        expect(history?.score('te', 'org.example.Tea.desktop', NOW)).toBe(4);
    });
});

describe('History.recent', () => {
    it('lists each result once, most recent pick first', () => {
        const history = new History();
        history.record('te', 'org.example.Tea.desktop', NOW - 3 * DAY);
        history.record('ca', 'org.example.Cake.desktop', NOW - 2 * DAY);
        history.record('tea', 'org.example.Tea.desktop', NOW - DAY);
        expect(history.recent()).toEqual(['org.example.Tea.desktop', 'org.example.Cake.desktop']);
    });
});

describe('promote', () => {
    const items = [
        { id: 'a', group: 'local' },
        { id: 'b', group: 'local' },
        { id: 'c', group: 'local' },
        { id: 'd', group: 'provider:x' },
        { id: 'e', group: 'provider:x' },
    ];
    const ids = (scores: Record<string, number>): string[] =>
        promote(
            items,
            (item) => item.group,
            (item) => scores[item.id] ?? 0,
        ).map((item) => item.id);

    it('keeps the order without scores', () => {
        expect(ids({})).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('puts a scored result first in its group', () => {
        expect(ids({ c: 1 })).toEqual(['c', 'a', 'b', 'd', 'e']);
    });

    it('orders scored results by score', () => {
        expect(ids({ b: 1, c: 2 })).toEqual(['c', 'b', 'a', 'd', 'e']);
    });

    it('keeps the order of results with equal scores', () => {
        expect(ids({ b: 1, c: 1 })).toEqual(['b', 'c', 'a', 'd', 'e']);
    });

    it('never moves a result out of its group', () => {
        expect(ids({ e: 5 })).toEqual(['a', 'b', 'c', 'e', 'd']);
    });
});

class FakeFile implements HistoryFile {
    text: string | null;
    loadError: Error | null = null;
    saveError: Error | null = null;
    setAsideError: Error | null = null;
    saves: string[] = [];
    setAsides = 0;
    closed = false;
    #release: (() => void) | null = null;
    #holding = false;
    #loadGate: Promise<undefined> | null = null;

    constructor(text: string | null) {
        this.text = text;
    }

    /** Holds load() until the returned function is called. */
    holdLoad(): () => void {
        const gate = Promise.withResolvers<undefined>();
        this.#loadGate = gate.promise;
        return () => {
            gate.resolve(undefined);
        };
    }

    /** Holds the next save() until releaseSave() is called. */
    holdSave(): void {
        this.#release = null;
        this.#holding = true;
    }

    releaseSave(): void {
        this.#holding = false;
        this.#release?.();
    }

    async load(): Promise<string | null> {
        if (this.#loadGate !== null) await this.#loadGate;
        if (this.loadError !== null) throw this.loadError;
        return this.text;
    }

    async save(text: string): Promise<void> {
        if (this.#holding)
            await new Promise<void>((resolve) => {
                this.#release = resolve;
            });
        if (this.saveError !== null) throw this.saveError;
        this.saves.push(text);
        this.text = text;
    }

    setAside(): Promise<void> {
        this.setAsides++;
        if (this.setAsideError !== null) return Promise.reject(this.setAsideError);
        this.text = null;
        return Promise.resolve();
    }

    close(): void {
        this.closed = true;
    }
}

class FakeLog {
    warnings: string[] = [];
    errors: string[] = [];
    warn(message: string): void {
        this.warnings.push(message);
    }
    error(message: string): void {
        this.errors.push(message);
    }
}

function store(file: FakeFile, log = new FakeLog()): HistoryStore {
    return new HistoryStore(file, log, () => NOW);
}

function savedEntries(file: FakeFile): unknown {
    const last = file.saves.at(-1);
    return last === undefined ? undefined : (JSON.parse(last) as { entries: unknown }).entries;
}

describe('HistoryStore', () => {
    it('loads the entries in the file', async () => {
        const file = new FakeFile(
            historyFile([{ prefix: 'te', id: 'org.example.Tea.desktop', count: 3, lastPick: NOW }]),
        );
        const history = store(file);
        await history.load();
        expect(history.history.score('te', 'org.example.Tea.desktop', NOW)).toBe(3);
    });

    it('says that there is no file yet', async () => {
        await expect(store(new FakeFile(null)).load()).resolves.toBe(false);
    });

    it('says that there was a file, also a corrupt one', async () => {
        await expect(store(new FakeFile(historyFile([]))).load()).resolves.toBe(true);
        await expect(store(new FakeFile('not json'), new FakeLog()).load()).resolves.toBe(true);
    });

    it('takes a file that cannot be read for one that is there', async () => {
        const file = new FakeFile(null);
        file.loadError = new Error('g-io-error-quark 14');
        await expect(store(file, new FakeLog()).load()).resolves.toBe(true);
    });

    it('saves a pick when there was no file yet', async () => {
        const file = new FakeFile(null);
        const history = store(file);
        await history.load();
        history.record('te', 'org.example.Tea.desktop');
        await history.settled();
        expect(savedEntries(file)).toEqual([
            { prefix: 'te', id: 'org.example.Tea.desktop', count: 1, lastPick: NOW },
        ]);
    });

    it('keeps picks made while loading and saves them after the load', async () => {
        const file = new FakeFile(
            historyFile([{ prefix: 'te', id: 'org.example.Tea.desktop', count: 3, lastPick: NOW }]),
        );
        const release = file.holdLoad();
        const history = store(file);
        const loading = history.load();
        history.record('te', 'org.example.Tea.desktop');
        expect(file.saves).toHaveLength(0);
        release();
        await loading;
        await history.settled();
        expect(savedEntries(file)).toEqual([
            { prefix: 'te', id: 'org.example.Tea.desktop', count: 4, lastPick: NOW },
        ]);
    });

    it('writes picks made during a save in a second save', async () => {
        const file = new FakeFile(null);
        const history = store(file);
        await history.load();
        file.holdSave();
        history.record('te', 'org.example.Tea.desktop');
        history.record('ca', 'org.example.Cake.desktop');
        file.releaseSave();
        await history.settled();
        expect(file.saves).toHaveLength(2);
        expect(History.parse(file.saves[1] ?? '')?.size).toBe(2);
    });

    it('runs read-only with a warning when the file cannot be read', async () => {
        const file = new FakeFile(null);
        file.loadError = new Error('g-io-error-quark 14');
        const log = new FakeLog();
        const history = store(file, log);
        await history.load();
        history.record('te', 'org.example.Tea.desktop');
        await history.settled();
        expect(file.saves).toHaveLength(0);
        expect(log.warnings).toEqual([
            'pick history: cannot read the file (g-io-error-quark 14); picks are not saved',
        ]);
    });

    it('still ranks with picks made after the file could not be read', async () => {
        const file = new FakeFile(null);
        file.loadError = new Error('g-io-error-quark 14');
        const history = store(file, new FakeLog());
        await history.load();
        history.record('te', 'org.example.Tea.desktop');
        expect(history.history.score('te', 'org.example.Tea.desktop', NOW)).toBe(1);
    });

    it('moves a corrupt file aside and logs one error without its contents', async () => {
        const file = new FakeFile('{"version": 1, "entries": [{"prefix": "secret tea"');
        const log = new FakeLog();
        const history = store(file, log);
        await history.load();
        expect(file.setAsides).toBe(1);
        expect(log.errors).toEqual([
            'pick history: the file is corrupt or of an unknown version; moved it to history.json.corrupt',
        ]);
    });

    it('moves a file of an unknown version aside', async () => {
        const file = new FakeFile(historyFile([], 7));
        const history = store(file, new FakeLog());
        await history.load();
        expect(file.setAsides).toBe(1);
    });

    it('starts empty and saves again after moving a corrupt file aside', async () => {
        const file = new FakeFile('not json');
        const history = store(file, new FakeLog());
        await history.load();
        history.record('te', 'org.example.Tea.desktop');
        await history.settled();
        expect(savedEntries(file)).toEqual([
            { prefix: 'te', id: 'org.example.Tea.desktop', count: 1, lastPick: NOW },
        ]);
    });

    it('runs read-only when a corrupt file cannot be moved aside', async () => {
        const file = new FakeFile('not json');
        file.setAsideError = new Error('g-io-error-quark 14');
        const log = new FakeLog();
        const history = store(file, log);
        await history.load();
        history.record('te', 'org.example.Tea.desktop');
        await history.settled();
        expect(file.saves).toHaveLength(0);
        expect(log.errors).toEqual([
            'pick history: the file is corrupt and cannot be moved aside (g-io-error-quark 14); picks are not saved',
        ]);
    });

    it('logs a failed save with its error code only', async () => {
        const file = new FakeFile(null);
        file.saveError = new Error('g-io-error-quark 15');
        const log = new FakeLog();
        const history = store(file, log);
        await history.load();
        history.record('secret tea', 'org.example.Tea.desktop');
        await history.settled();
        expect(log.warnings).toEqual(['pick history: cannot save the file (g-io-error-quark 15)']);
    });

    it('tries to save again on the next pick after a failed save', async () => {
        const file = new FakeFile(null);
        file.saveError = new Error('g-io-error-quark 15');
        const history = store(file, new FakeLog());
        await history.load();
        history.record('te', 'org.example.Tea.desktop');
        await history.settled();
        file.saveError = null;
        history.record('ca', 'org.example.Cake.desktop');
        await history.settled();
        expect(History.parse(file.saves[0] ?? '')?.size).toBe(2);
    });

    it('closes the file on close', () => {
        const file = new FakeFile(null);
        store(file).close();
        expect(file.closed).toBe(true);
    });

    it('saves nothing after close', async () => {
        const file = new FakeFile(null);
        const history = store(file);
        await history.load();
        history.close();
        history.record('te', 'org.example.Tea.desktop');
        await history.settled();
        expect(file.saves).toHaveLength(0);
    });

    it('logs nothing when a load fails after close', async () => {
        const file = new FakeFile(null);
        file.loadError = new Error('g-io-error-quark 19');
        const release = file.holdLoad();
        const log = new FakeLog();
        const history = store(file, log);
        const loading = history.load();
        history.close();
        release();
        await loading;
        expect(log.warnings).toEqual([]);
    });
});

describe('History.forget', () => {
    it('removes the result under every prefix and keeps the others', () => {
        const history = new History();
        history.record('te', 'org.example.Tea.desktop', NOW);
        history.record('tea', 'org.example.Tea.desktop', NOW);
        history.record('te', 'org.example.Text.desktop', NOW);
        history.forget('org.example.Tea.desktop');
        expect(history.recent()).toEqual(['org.example.Text.desktop']);
        expect(history.size).toBe(1);
    });
});

describe('HistoryStore.forget', () => {
    const TEA = { prefix: 'te', id: 'org.example.Tea.desktop', count: 3, lastPick: NOW };
    const CAKE = { prefix: 'ca', id: 'org.example.Cake.desktop', count: 1, lastPick: NOW };

    it('writes the file without the result at once', async () => {
        const file = new FakeFile(historyFile([TEA, CAKE]));
        const history = store(file);
        await history.load();
        history.forget(TEA.id);
        await history.settled();
        expect(savedEntries(file)).toEqual([CAKE]);
    });

    it('drops a pick made before the file was read, and the entries of the file', async () => {
        const file = new FakeFile(historyFile([TEA, CAKE]));
        const release = file.holdLoad();
        const history = store(file);
        const loading = history.load();
        history.record('te', TEA.id);
        history.forget(TEA.id);
        release();
        await loading;
        await history.settled();
        expect(history.history.score('', TEA.id, NOW)).toBe(0);
        expect(savedEntries(file)).toEqual([CAKE]);
    });

    it('keeps a pick made after the forget and before the file was read', async () => {
        const file = new FakeFile(historyFile([TEA]));
        const release = file.holdLoad();
        const history = store(file);
        const loading = history.load();
        history.record('te', TEA.id);
        history.forget(TEA.id);
        history.record('te', TEA.id);
        release();
        await loading;
        await history.settled();
        expect(savedEntries(file)).toEqual([{ ...TEA, count: 1 }]);
    });

    it('is written by one more write when it comes during a write', async () => {
        const file = new FakeFile(historyFile([TEA]));
        const history = store(file);
        await history.load();
        file.holdSave();
        history.record('ca', CAKE.id);
        history.forget(TEA.id);
        file.releaseSave();
        await history.settled();
        expect(file.saves).toHaveLength(2);
        expect(savedEntries(file)).toEqual([CAKE]);
    });

    it('forgets in memory and writes nothing when the file cannot be read', async () => {
        const file = new FakeFile(historyFile([TEA]));
        file.loadError = new Error('g-io-error-quark 14');
        const history = store(file);
        await history.load();
        history.record('te', TEA.id);
        history.forget(TEA.id);
        await history.settled();
        expect(history.history.score('', TEA.id, NOW)).toBe(0);
        expect(file.saves).toHaveLength(0);
    });

    it('logs a failed write and leaves the result forgotten', async () => {
        const file = new FakeFile(historyFile([TEA]));
        const log = new FakeLog();
        const history = store(file, log);
        await history.load();
        file.saveError = new Error('g-io-error-quark 14');
        history.forget(TEA.id);
        await history.settled();
        expect(log.warnings).toEqual(['pick history: cannot save the file (g-io-error-quark 14)']);
        expect(history.history.score('', TEA.id, NOW)).toBe(0);
    });

    it('writes nothing after close', async () => {
        const file = new FakeFile(historyFile([TEA]));
        const history = store(file);
        await history.load();
        history.close();
        history.forget(TEA.id);
        await history.settled();
        expect(file.saves).toHaveLength(0);
    });
});
