import { describe, expect, it } from 'vitest';

import { PROGRAM_TYPES, showsInFiles } from '../src/lib/program-types.js';

const file = (contentType: string | null, hasDefaultApp = true) => ({
    folder: false,
    contentType,
    hasDefaultApp,
});

describe('showsInFiles', () => {
    // Names of the shared MIME database, one or more per group of section 10.16.
    it.each([
        'application/x-executable',
        'application/vnd.appimage',
        'application/x-msdownload',
        'application/x-ms-dos-executable',
        'application/vnd.microsoft.portable-executable',
        'application/x-msi',
        'application/x-ms-shortcut',
        'application/x-bat',
        'application/hta',
        'text/x-shellscript',
        'application/x-shellscript',
        'text/x-python3',
        'application/x-java',
        'application/x-java-jnlp-file',
        'application/java-archive',
        'application/vnd.efi.iso',
        'application/x-cd-image',
        'application/x-qemu-disk',
        'application/vnd.debian.binary-package',
        'application/x-rpm',
        'application/vnd.flatpak.ref',
        'application/vnd.snap',
        'application/vnd.ms-cab-compressed',
        'application/x-xpinstall',
        'application/x-desktop',
    ])('shows a %s in Files', (type) => {
        expect(showsInFiles(file(type))).toBe(true);
    });

    it.each([
        'text/plain',
        'text/markdown',
        'application/pdf',
        'application/json',
        'text/javascript',
        'image/png',
        'video/quicktime',
        'application/zip',
        'application/vnd.oasis.opendocument.text',
    ])('opens a %s', (type) => {
        expect(showsInFiles(file(type))).toBe(false);
    });

    it('shows a file without a default app, or of an unknown type, in Files', () => {
        expect(showsInFiles(file('text/plain', false))).toBe(true);
        expect(showsInFiles(file(null))).toBe(true);
    });

    it('opens a folder, whatever the rest says', () => {
        const folder = { folder: true, contentType: 'inode/directory', hasDefaultApp: false };
        expect(showsInFiles(folder)).toBe(false);
    });

    it('lists only names of the form type/subtype', () => {
        for (const type of PROGRAM_TYPES) expect(type).toMatch(/^[a-z-]+\/[a-z0-9.+-]+$/);
    });
});
