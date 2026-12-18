import { describe, expect, it } from 'vitest';

import { portalAppPath, portalBindings, portalSource } from '../src/lib/portal.js';

const APP = 'org.example.Recorder';

describe('portalAppPath', () => {
    it('puts the app id under the global shortcuts path', () => {
        expect(portalAppPath(APP)).toBe(`/org/gnome/settings-daemon/global-shortcuts/${APP}/`);
    });

    it('refuses an app id that gives an invalid settings path', () => {
        expect(portalAppPath('')).toBeNull();
        expect(portalAppPath('/org.example.Lead')).toBeNull();
        expect(portalAppPath('org.example.Trail/')).toBeNull();
        expect(portalAppPath('org.example//Double')).toBeNull();
    });
});

describe('portalSource', () => {
    it('names the app and the shortcut id', () => {
        expect(portalSource(APP, 'start-recording')).toBe(`app ${APP} shortcut start-recording`);
    });
});

describe('portalBindings', () => {
    it('returns one binding per shortcut', () => {
        expect(
            portalBindings(APP, [
                ['start-recording', { description: 'Start', shortcuts: ['<Super>slash'] }],
                ['stop-recording', { shortcuts: ['<Control><Alt>t', '<Shift><Super>s'] }],
            ]),
        ).toEqual([
            { source: portalSource(APP, 'start-recording'), accelerators: ['<Super>slash'] },
            {
                source: portalSource(APP, 'stop-recording'),
                accelerators: ['<Control><Alt>t', '<Shift><Super>s'],
            },
        ]);
    });

    it('keeps the description out of the binding', () => {
        const [binding] = portalBindings(APP, [
            ['start-recording', { description: 'Invented description', shortcuts: ['<Super>r'] }],
        ]);
        expect(JSON.stringify(binding)).not.toContain('Invented description');
    });

    it('returns nothing for a value that is not a list', () => {
        expect(portalBindings(APP, undefined)).toEqual([]);
        expect(portalBindings(APP, 'start-recording')).toEqual([]);
        expect(portalBindings(APP, { shortcuts: ['<Super>slash'] })).toEqual([]);
    });

    it('skips an entry that is not an id and a dictionary', () => {
        expect(
            portalBindings(APP, [
                'start-recording',
                [],
                [7, { shortcuts: ['<Super>slash'] }],
                ['start-recording', ['<Super>slash']],
                ['start-recording', null],
            ]),
        ).toEqual([]);
    });

    it('skips a shortcut without an accelerator list', () => {
        expect(
            portalBindings(APP, [
                ['no-list', { description: 'Start' }],
                ['a-string', { shortcuts: '<Super>slash' }],
            ]),
        ).toEqual([]);
    });

    it('drops an accelerator that is not a string', () => {
        expect(portalBindings(APP, [['mixed', { shortcuts: [3, '<Super>slash', null] }]])).toEqual([
            { source: portalSource(APP, 'mixed'), accelerators: ['<Super>slash'] },
        ]);
    });
});
