import { describe, expect, it } from 'vitest';

import { FirstRun, type FirstRunHost, type Reader, welcomeText } from '../src/lib/welcome.js';

class FakeHost implements FirstRunHost {
    isShown = false;
    isChanged = false;
    hasOwnShortcut = false;
    writable = true;
    failing = false;
    answer = Promise.resolve(false);
    readonly calls: string[] = [];

    shown(): boolean {
        return this.isShown;
    }

    changed(): boolean {
        // A written welcome-shown is a value of its own.
        return this.isChanged || this.calls.includes('remember');
    }

    ownShortcut(): boolean {
        return this.hasOwnShortcut;
    }

    remember(): boolean {
        this.calls.push('remember');
        return this.writable;
    }

    shared(): Promise<boolean> {
        this.calls.push('check');
        return this.answer;
    }

    show(reader: Reader, shared: boolean): void {
        if (this.failing) throw new RangeError('invented failure');
        this.calls.push(`show ${reader}${shared ? ' shared' : ''}`);
    }
}

async function decide(host: FakeHost, hadFile: Promise<boolean> = Promise.resolve(false)) {
    const reports: string[] = [];
    await new FirstRun().decide(hadFile, host, (message) => reports.push(message));
    return reports;
}

describe('welcomeText', () => {
    it('asks for a shortcut when none works', () => {
        expect(welcomeText(null, false)).toBe('choose');
    });

    it('says that the keys are shared', () => {
        expect(welcomeText('Super+/', true)).toBe('shared');
    });

    it('names the shortcut otherwise', () => {
        expect(welcomeText('Super+/', false)).toBe('open');
    });
});

describe('FirstRun', () => {
    it('records the first run before it shows the notification', async () => {
        const host = new FakeHost();
        await decide(host);
        expect(host.calls).toEqual(['check', 'remember', 'show new']);
    });

    it('does nothing once it was shown', async () => {
        const host = new FakeHost();
        host.isShown = true;
        await decide(host);
        expect(host.calls).toEqual([]);
    });

    it('tells of the new default when there was a pick history', async () => {
        const host = new FakeHost();
        await decide(host, Promise.resolve(true));
        expect(host.calls).toEqual(['check', 'remember', 'show returning']);
    });

    it('tells of the new default when a setting has a value of its own', async () => {
        const host = new FakeHost();
        host.isChanged = true;
        await decide(host);
        expect(host.calls).toEqual(['check', 'remember', 'show returning']);
    });

    it('only records it when the user chose a shortcut', async () => {
        const host = new FakeHost();
        host.isChanged = true;
        host.hasOwnShortcut = true;
        await decide(host, Promise.resolve(true));
        expect(host.calls).toEqual(['remember']);
    });

    it('does nothing when cancelled before the history read ends', async () => {
        const host = new FakeHost();
        let end: (hadFile: boolean) => void = () => undefined;
        const read = new Promise<boolean>((resolve) => {
            end = resolve;
        });
        const firstRun = new FirstRun();
        const decided = firstRun.decide(read, host, () => undefined);
        firstRun.cancel();
        end(false);
        await decided;
        expect(host.calls).toEqual([]);
    });

    it('passes on that another shortcut uses the keys', async () => {
        const host = new FakeHost();
        host.answer = Promise.resolve(true);
        await decide(host);
        expect(host.calls).toEqual(['check', 'remember', 'show new shared']);
    });

    it('records nothing when cancelled during the check of the shortcuts', async () => {
        const host = new FakeHost();
        const firstRun = new FirstRun();
        host.shared = () => {
            firstRun.cancel();
            return Promise.resolve(true);
        };
        await firstRun.decide(Promise.resolve(false), host, () => undefined);
        expect(host.calls).toEqual([]);
    });

    it('records nothing and reports it when the check of the shortcuts fails', async () => {
        const host = new FakeHost();
        host.answer = Promise.reject(new TypeError('invented'));
        const reports = await decide(host);
        expect(host.calls).toEqual(['check']);
        expect(reports[0]).toMatch(/^first run failed: TypeError/);
    });

    it('shows nothing and reports it when the key cannot be written', async () => {
        const host = new FakeHost();
        host.writable = false;
        const reports = await decide(host);
        expect(host.calls).toEqual(['check', 'remember']);
        expect(reports).toEqual(['first run: cannot record it, so no notification']);
    });

    it('reports a notification that fails, without its message', async () => {
        const host = new FakeHost();
        host.failing = true;
        const reports = await decide(host);
        expect(reports).toHaveLength(1);
        expect(reports[0]).toMatch(/^first run failed: RangeError/);
        expect(reports[0]).not.toContain('invented');
    });

    it('reports a history read that rejects', async () => {
        const host = new FakeHost();
        const reports = await decide(host, Promise.reject(new TypeError('invented')));
        expect(host.calls).toEqual([]);
        expect(reports[0]).toMatch(/^first run failed: TypeError/);
    });
});
