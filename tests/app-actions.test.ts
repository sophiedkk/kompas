import { describe, expect, it } from 'vitest';

import { type AppWithActions, listedActions, rankActions } from '../src/lib/app-actions.js';
import { Tier } from '../src/lib/match.js';

function app(name: string, ...actions: string[]): AppWithActions {
    return {
        id: `${name.toLowerCase().replaceAll(' ', '-')}.desktop`,
        name,
        actions: actions.map((action) => ({
            id: action.toLowerCase().replaceAll(' ', '-'),
            name: action,
        })),
    };
}

const browser = app('Quokka Browser', 'New Window', 'New Private Window', 'Profile Manager');

function found(query: string, apps: readonly AppWithActions[] = [browser]): string[] {
    return rankActions(query, apps, new Map()).map(
        (each) => `${each.app.name}: ${each.action.name}`,
    );
}

describe('listedActions', () => {
    it('leaves out new-window and keeps the order of the file', () => {
        expect(listedActions(browser.actions).map(({ name }) => name)).toEqual([
            'New Private Window',
            'Profile Manager',
        ]);
    });

    it('lists at most 8, not counting new-window', () => {
        const many = app('Many', 'New Window', ...'abcdefghij'.split(''));
        expect(listedActions(many.actions).map(({ name }) => name)).toEqual('abcdefgh'.split(''));
    });
});

describe('rankActions', () => {
    it('finds an action by words of the app and of the action', () => {
        expect(rankActions('quokka private', [browser], new Map())).toEqual([
            { app: browser, action: browser.actions[1], tier: Tier.AppAction },
        ]);
    });

    it('takes the words in any order, without case and accents', () => {
        expect(found('PRIVÉ quokka', [app('Quokka', 'Mode prive')])).toEqual([
            'Quokka: Mode prive',
        ]);
    });

    it('finds nothing for one word', () => {
        expect(found('private')).toEqual([]);
        expect(found('quokka quokka')).toEqual([]);
    });

    it("needs a word in the app's name", () => {
        expect(found('private window')).toEqual([]);
    });

    it("needs a word in the action's name alone", () => {
        expect(found('quokka browser')).toEqual([]);
        expect(found('quokka brow', [app('Quokka Browser', 'Browser Profiles')])).toEqual([]);
    });

    it("needs two letters for the word in the action's name alone", () => {
        expect(found('quokka v')).toEqual([]);
        expect(found('quokka pr')).toEqual([
            'Quokka Browser: New Private Window',
            'Quokka Browser: Profile Manager',
        ]);
    });

    it('needs every word in one of the two names', () => {
        expect(found('quokka private zebra')).toEqual([]);
    });

    it('never finds new-window', () => {
        expect(found('quokka new win')).toEqual(['Quokka Browser: New Private Window']);
    });

    it('gives at most 2 actions of each app', () => {
        const many = app('Quokka', 'Mode One', 'Mode Two', 'Mode Three');
        expect(found('quokka mode', [many])).toEqual(['Quokka: Mode One', 'Quokka: Mode Two']);
    });

    it('orders the apps by use, then by name', () => {
        const apps = ['Zed', 'Amber', 'Birch'].map((name) => app(`Quokka ${name}`, 'Private Mode'));
        const use = new Map([['quokka-zed.desktop', 0]]);
        expect(rankActions('quokka private', apps, use).map((each) => each.app.name)).toEqual([
            'Quokka Zed',
            'Quokka Amber',
            'Quokka Birch',
        ]);
    });
});
