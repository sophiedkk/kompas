import { describe, expect, it } from 'vitest';

import {
    boxWidthEm,
    detailsText,
    isNarrow,
    fittedSize,
    limitedWidth,
    mayStillBeWritten,
    previewFileUri,
    tilesThatFit,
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

describe('fittedSize', () => {
    const BOX = { width: 36, height: 36 };

    it('shrinks a wide picture in its own proportions', () => {
        expect(fittedSize({ width: 1920, height: 1080 }, BOX)).toEqual({ width: 36, height: 20 });
    });

    it('never enlarges a small picture', () => {
        expect(fittedSize({ width: 7, height: 4 }, BOX)).toEqual({ width: 7, height: 4 });
    });

    it('keeps at least one pixel of a very thin picture', () => {
        expect(fittedSize({ width: 100_000, height: 1 }, BOX)).toEqual({ width: 36, height: 1 });
    });
});

// Section 5.10: below 35em of list width the headings show their icon alone.
describe('isNarrow', () => {
    it.each([
        ['the default width', 48 * 16, false, false],
        ['35em', 35 * 16, false, false],
        ['below 35em', 34 * 16, false, true],
        ['35em of list beside the pane', 56 * 16, true, false],
        ['less than 35em of list beside the pane', 55 * 16, true, true],
    ])('judges %s', (_name, contentPx, paneOpen, narrow) => {
        expect(isNarrow(contentPx, 16, paneOpen)).toBe(narrow);
    });
});

describe('tilesThatFit', () => {
    it.each([
        ['six on the default width', 48 * 16, false, 6],
        ['no more than six on a wide popup', 80 * 16, false, 6],
        ['six on exactly six tiles', 46.5 * 16, false, 6],
        ['five just below six tiles', 46.4 * 16, false, 5],
        ['three on the narrowest width', 30 * 16, false, 3],
        ['the list beside the pane', 52 * 16, true, 4],
        ['one when not even one fits', 5 * 16, false, 1],
    ])('gives %s', (_name, contentPx, paneOpen, tiles) => {
        expect(tilesThatFit(contentPx, 16, paneOpen)).toBe(tiles);
    });

    // An em that is no whole number of pixels must not cost a tile.
    it('counts an exact multiple of a tile despite floating point', () => {
        expect(tilesThatFit(46.5 * 14.666666666666666, 14.666666666666666, false)).toBe(6);
    });
});

describe('mayStillBeWritten', () => {
    const now = 1_000_000;

    it.each([0, 1, 2])('holds for a file changed %i seconds ago', (age) => {
        expect(mayStillBeWritten(now - age, now)).toBe(true);
    });

    it.each([3, 60])('does not hold for a file changed %i seconds ago', (age) => {
        expect(mayStillBeWritten(now - age, now)).toBe(false);
    });

    it('does not hold for a time in the future', () => {
        expect(mayStillBeWritten(now + 1, now)).toBe(false);
    });
});
