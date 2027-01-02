import { describe, expect, it } from 'vitest';

import { type Engine, NOTHING_FOUND, type ResultItem } from '../src/result.js';
import { ViewSwitch } from '../src/sources/views.js';

function fake(name: string, calls: string[]): Engine {
    const item = { id: name } as ResultItem;
    return {
        open: () => {
            calls.push(`${name} open`);
        },
        search: (query) => {
            calls.push(`${name} search ${query}`);
            return NOTHING_FOUND;
        },
        resolve: () => item,
        setRowLimit: (limit) => {
            calls.push(`${name} limit ${String(limit)}`);
            return name === 'results' ? NOTHING_FOUND : null;
        },
        forget: (id) => {
            calls.push(`${name} forget ${id}`);
            return name === 'results' ? NOTHING_FOUND : null;
        },
        close: () => {
            calls.push(`${name} close`);
        },
    };
}

function switched(empty = false) {
    const calls: string[] = [];
    const views = new ViewSwitch(fake('results', calls), fake('clipboard', calls), () => empty);
    return { views, calls };
}

const UPDATE = () => undefined;

describe('ViewSwitch', () => {
    it('searches the normal engine at first', () => {
        const { views, calls } = switched();
        views.open();
        views.search('a', UPDATE);
        expect(calls).toEqual(['results open', 'results search a']);
    });

    it('sends what is typed in the clipboard view to that engine only', () => {
        const { views, calls } = switched();
        views.open();
        views.show('clipboard');
        views.search('invented', UPDATE);
        expect(calls).toEqual([
            'results open',
            'results close',
            'clipboard open',
            'clipboard search invented',
        ]);
    });

    it('opens the view asked for before the popup opened', () => {
        const { views, calls } = switched();
        views.show('clipboard');
        views.open();
        expect(calls).toEqual(['clipboard open']);
    });

    it('does nothing for the view it shows', () => {
        const { views, calls } = switched();
        views.open();
        views.show('results');
        expect(calls).toEqual(['results open']);
    });

    it('closes the engine of the view and returns to the normal one', () => {
        const { views, calls } = switched();
        views.open();
        views.show('clipboard');
        calls.length = 0;
        views.close();
        expect([calls, views.view]).toEqual([['clipboard close'], 'results']);
    });

    it('gives the row limit to both engines and returns what the shown one lists', () => {
        const { views, calls } = switched();
        expect(views.setRowLimit(4)).toBe(NOTHING_FOUND);
        views.show('clipboard');
        expect(views.setRowLimit(5)).toBeNull();
        expect(calls).toEqual([
            'results limit 4',
            'clipboard limit 4',
            'clipboard limit 5',
            'results limit 5',
        ]);
    });

    it('resolves in the normal engine also in the clipboard view', () => {
        const { views } = switched();
        views.show('clipboard');
        expect(views.resolve('x')?.id).toBe('results');
    });

    it('says whether the history is empty', () => {
        expect([switched(true), switched()].map(({ views }) => views.historyEmpty)).toEqual([
            true,
            false,
        ]);
    });
});

describe('ViewSwitch forget', () => {
    it('forgets in the engine of the view shown', () => {
        const { views, calls } = switched();
        views.open();
        expect(views.forget('invented')).toBe(NOTHING_FOUND);
        views.show('clipboard');
        expect(views.forget('invented')).toBeNull();
        expect(calls.filter((call) => call.includes('forget'))).toEqual([
            'results forget invented',
            'clipboard forget invented',
        ]);
    });
});
