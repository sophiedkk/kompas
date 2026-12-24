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
