import { describe, expect, it } from 'vitest';

import {
    boxWidthEm,
    detailsText,
    limitedWidth,
    previewFileUri,
    shownFolder,
} from '../src/lib/preview.js';

const FILES = 'provider:org.gnome.Nautilus.desktop:';

describe('previewFileUri', () => {
    it('gives the URI of a file result of the Files provider', () => {
        expect(previewFileUri(`${FILES}file:///invented/a:b.txt`)).toBe('file:///invented/a:b.txt');
    });

    it('reads the scheme without regard to case', () => {
        expect(previewFileUri(`${FILES}FILE:///invented`)).toBe('FILE:///invented');
    });

    it.each(['sftp://invented/a', 'trash:///a', 'filex:///a', 'no-scheme'])(
        'gives nothing for %s',
        (uri) => {
            expect(previewFileUri(`${FILES}${uri}`)).toBeNull();
        },
    );

    it('gives nothing for a result of another provider or source', () => {
        expect(previewFileUri('provider:invented.desktop:file:///a')).toBeNull();
        expect(previewFileUri('invented.desktop')).toBeNull();
    });
});

describe('detailsText', () => {
    it('gives each fact its own line', () => {
        const facts = { type: 'Text', size: '2 kB', modified: 'Monday', folder: '~' };
        expect(detailsText(facts)).toBe('Text\n2 kB\nMonday\n~');
    });

    it('leaves out what a folder or a missing time lacks', () => {
        const facts = { type: 'Folder', size: null, modified: null, folder: '~' };
        expect(detailsText(facts)).toBe('Folder\n~');
    });
});

describe('shownFolder', () => {
    it.each([
        ['/home/invented', '~'],
        ['/home/invented/Documents', '~/Documents'],
        ['/home/inventedly', '/home/inventedly'],
        ['/srv/data', '/srv/data'],
    ])('shows %s as %s, isolated', (folder, shown) => {
        expect(shownFolder(folder, '/home/invented')).toBe(`\u2068${shown}\u2069`);
    });

    it('cleans the folder before it isolates it', () => {
        expect(shownFolder('/a\n\u202Eb', '/home/invented')).toBe('\u2068/a b\u2069');
    });
});

describe('boxWidthEm', () => {
    it('adds the pane and its distance to the list only while it is open', () => {
        expect(boxWidthEm(40, false)).toBe(40);
        expect(boxWidthEm(40, true)).toBe(61);
    });
});

describe('limitedWidth', () => {
    it('keeps a width within 90% of the monitor, padding included', () => {
        expect(limitedWidth(860, 1000, 40)).toBeNull();
    });

    it('cuts a width that passes the limit to the limit less the padding', () => {
        expect(limitedWidth(861, 1000, 40)).toBe(860);
    });
});
