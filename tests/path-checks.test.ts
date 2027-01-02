import { describe, expect, it, vi } from 'vitest';

import { LatestChecks } from '../src/lib/path-checks.js';

interface Call {
    readonly path: string;
    resolve(result: string): void;
    reject(thrown: Error): void;
}

// A check that answers only when the test tells it to, so one can hang.
function fakeChecks() {
    const calls: Call[] = [];
    const failed = vi.fn();
    const answers: string[] = [];
    const checks = new LatestChecks<string>(
        (path) =>
            new Promise((resolve, reject) => {
                calls.push({ path, resolve, reject });
            }),
        failed,
    );
    const ask = (path: string): void => {
        checks.ask(path, (result) => answers.push(result));
    };
    const call = (index: number): Call => {
        const found = calls[index];
        if (found === undefined) throw new Error(`no call ${String(index)}`);
        return found;
    };
    const asked = (): string[] => calls.map((each) => each.path);
    return { checks, ask, call, asked, answers, failed };
}

// Every reaction of a settled promise has run after one turn of the task queue.
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('LatestChecks', () => {
    it('answers the last path asked', async () => {
        const { ask, call, answers } = fakeChecks();
        ask('/a');
        call(0).resolve('A');
        await settled();
        expect(answers).toEqual(['A']);
    });

    it('drops the answer for an older text', async () => {
        const { ask, call, answers } = fakeChecks();
        ask('/a');
        ask('/b');
        call(1).resolve('B');
        call(0).resolve('A');
        await settled();
        expect(answers).toEqual(['B']);
    });

    it('runs the next check while one hangs', async () => {
        const { ask, call, answers } = fakeChecks();
        ask('/slow');
        ask('/a');
        call(1).resolve('A');
        await settled();
        ask('/b');
        call(2).resolve('B');
        await settled();
        expect(answers).toEqual(['A', 'B']);
    });

    it('runs two at once, and only the newest of those that wait', async () => {
        const { ask, call, asked, answers } = fakeChecks();
        for (const path of ['/1', '/2', '/3', '/4']) ask(path);
        expect(asked()).toEqual(['/1', '/2']);
        call(0).resolve('1');
        await settled();
        expect(asked()).toEqual(['/1', '/2', '/4']);
        call(2).resolve('4');
        await settled();
        expect(answers).toEqual(['4']);
    });

    it('waits for a running check in the same folder', () => {
        const { ask, asked } = fakeChecks();
        ask('/net/a');
        ask('/net/other');
        expect(asked()).toEqual(['/net/a']);
    });

    it('keeps a place free while you type on in a folder that hangs', async () => {
        const { ask, call, asked, answers } = fakeChecks();
        for (const path of ['/net/a', '/net/ab', '/net/abc', '/net/']) ask(path);
        expect(asked()).toEqual(['/net/a']);
        ask('/etc');
        call(1).resolve('ETC');
        await settled();
        expect(answers).toEqual(['ETC']);
    });

    it('keeps the folders above a hanging folder checkable', async () => {
        for (const above of ['/', '/mnt', '/home/invented/']) {
            const { ask, asked } = fakeChecks();
            ask('/mnt/nas/x');
            ask(above);
            await settled();
            expect(asked()).toEqual(['/mnt/nas/x', above]);
        }
    });

    it('holds back only itself and what is in it for a mount directly in the root', () => {
        const { ask, asked } = fakeChecks();
        for (const path of ['/nas', '/nas/a', '/home/invented/b']) ask(path);
        expect(asked()).toEqual(['/nas', '/home/invented/b']);
    });

    it('takes one place while you delete letters or go deeper in a hanging folder', () => {
        const { ask, asked } = fakeChecks();
        for (const path of ['/mnt/nas/abc', '/mnt/nas/ab', '/mnt/nas/', '/mnt/nas', '/mnt/nas/a/b'])
            ask(path);
        expect(asked()).toEqual(['/mnt/nas/abc']);
    });

    it('checks the longer path once the shorter one is done', async () => {
        const { ask, call, asked, answers } = fakeChecks();
        ask('/other');
        ask('/d/a');
        ask('/d/ab');
        call(0).resolve('OTHER');
        await settled();
        expect(asked()).toEqual(['/other', '/d/a']);
        call(1).resolve('A');
        await settled();
        call(2).resolve('AB');
        await settled();
        expect(answers).toEqual(['AB']);
    });

    it('answers nothing and starts nothing after drop', async () => {
        const { checks, ask, call, asked, answers } = fakeChecks();
        for (const path of ['/1', '/2', '/3']) ask(path);
        checks.drop();
        call(0).resolve('1');
        call(1).resolve('2');
        await settled();
        expect(asked()).toEqual(['/1', '/2']);
        expect(answers).toEqual([]);
    });

    it('still counts a dropped check that runs', () => {
        const { checks, ask, asked } = fakeChecks();
        ask('/1');
        ask('/2');
        checks.drop();
        ask('/3');
        expect(asked()).toEqual(['/1', '/2']);
    });

    it('reports a check that fails, and frees its place', async () => {
        const { ask, call, asked, answers, failed } = fakeChecks();
        ask('/1');
        ask('/2');
        ask('/3');
        const thrown = new Error('invented');
        call(0).reject(thrown);
        await settled();
        expect(failed).toHaveBeenCalledExactlyOnceWith(thrown);
        expect(asked()).toEqual(['/1', '/2', '/3']);
        expect(answers).toEqual([]);
    });

    it('reports a check that throws at once', async () => {
        const thrown = new Error('invented');
        const failed = vi.fn();
        const checks = new LatestChecks<string>(() => {
            throw thrown;
        }, failed);
        checks.ask('/1', () => undefined);
        await settled();
        expect(failed).toHaveBeenCalledExactlyOnceWith(thrown);
    });
});
