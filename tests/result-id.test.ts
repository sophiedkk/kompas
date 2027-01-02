import { describe, expect, it } from 'vitest';

import {
    appActionResultId,
    commandResultId,
    isProviderResultId,
    isWindowResultId,
    linkResultId,
    parseAppActionResultId,
    providerPart,
    providerResultId,
    snippetResultId,
    windowResultId,
} from '../src/lib/result-id.js';

describe('providerResultId', () => {
    it('joins the desktop id and the result id after the prefix', () => {
        expect(providerResultId('org.invented.Notes.desktop', 'note-7')).toBe(
            'provider:org.invented.Notes.desktop:note-7',
        );
    });

    it('keeps colons in the result id', () => {
        expect(providerResultId('org.invented.Calc.desktop', 'a:b:c')).toBe(
            'provider:org.invented.Calc.desktop:a:b:c',
        );
    });
});

describe('windowResultId', () => {
    it('writes the window id in decimal after the prefix', () => {
        expect(windowResultId(42)).toBe('window:42');
    });
});

describe('isProviderResultId', () => {
    it('recognises a provider id', () => {
        expect(isProviderResultId('provider:org.invented.Notes.desktop:note-7')).toBe(true);
    });

    it('rejects window and app ids', () => {
        expect(isProviderResultId('window:42')).toBe(false);
        expect(isProviderResultId('org.invented.Notes.desktop')).toBe(false);
    });
});

describe('providerPart', () => {
    it('cuts the result id at the first colon after the desktop id', () => {
        expect(providerPart('provider:org.invented.Calc.desktop:12+30')).toBe(
            'provider:org.invented.Calc.desktop',
        );
    });

    it('cuts a result id that holds colons', () => {
        expect(providerPart(providerResultId('org.invented.Calc.desktop', 'a:b:c'))).toBe(
            'provider:org.invented.Calc.desktop',
        );
    });

    it('returns an id without a result id whole', () => {
        expect(providerPart('provider:org.invented.Calc.desktop')).toBe(
            'provider:org.invented.Calc.desktop',
        );
    });

    it('returns null for an id that is no provider id', () => {
        expect(providerPart('window:42')).toBeNull();
    });
});

describe('isWindowResultId', () => {
    it('accepts the id of a window', () => {
        expect(isWindowResultId(windowResultId(42))).toBe(true);
    });

    it('refuses the id of an app and of a provider result', () => {
        expect([
            isWindowResultId('org.invented.Tea.desktop'),
            isWindowResultId(providerResultId('org.invented.Notes.desktop', 'window:7')),
        ]).toEqual([false, false]);
    });
});

describe('commandResultId', () => {
    it('joins the fixed name after the prefix', () => {
        expect(commandResultId('dark-style')).toBe('command:dark-style');
    });

    it('is not a window or provider id', () => {
        const id = commandResultId('dark-style');
        expect(isWindowResultId(id) || isProviderResultId(id)).toBe(false);
    });
});

describe('linkResultId', () => {
    it('takes the first 16 digits of the checksum', () => {
        expect(linkResultId('0123456789abcdef0123456789abcdef')).toBe('link:0123456789abcdef');
    });
});

describe('snippetResultId', () => {
    it('puts the prefix before the snippet id', () => {
        expect(snippetResultId('0b9d1a52-invented')).toBe('snippet:0b9d1a52-invented');
    });
});

describe('appActionResultId', () => {
    it('names the app and the action, and reads them back', () => {
        const id = appActionResultId('org.invented.Notes.desktop', 'new-note');
        expect(id).toBe('app-action:org.invented.Notes.desktop:new-note');
        expect(parseAppActionResultId(id)).toEqual({
            appId: 'org.invented.Notes.desktop',
            actionId: 'new-note',
        });
    });

    it('reads nothing from another id, or from one without an action', () => {
        expect(parseAppActionResultId('org.invented.Notes.desktop')).toBeNull();
        expect(parseAppActionResultId('app-action:org.invented.Notes.desktop')).toBeNull();
    });
});
