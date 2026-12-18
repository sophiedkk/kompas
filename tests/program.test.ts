import { describe, expect, it } from 'vitest';

import { programName } from '../src/lib/program.js';

describe('programName', () => {
    it('takes the basename of a plain program', () => {
        expect(programName('/opt/notekit/bin/alpha-run %U')).toBe('alpha-run');
    });

    it('takes the --command value of a Flatpak app', () => {
        const exec =
            '/usr/bin/flatpak run --branch=stable --arch=x86_64 --command=notetool --file-forwarding org.example.Notes @@u %U @@';
        expect(programName(exec)).toBe('notetool');
    });

    it('gives null for a Flatpak app without --command', () => {
        expect(programName('/usr/bin/flatpak run org.example.Notes')).toBeNull();
    });

    it('looks through env and its assignments and options', () => {
        expect(programName('env -u NOTES_DEBUG NOTES_THEME=dark /usr/bin/notetool %F')).toBe(
            'notetool',
        );
    });

    it('skips the directory that env -C takes', () => {
        expect(programName('env -C /opt/notekit ./notetool')).toBe('notetool');
    });

    it('gives null for env -S, which packs the command into one string', () => {
        expect(programName('env -S "notetool --new"')).toBeNull();
    });

    it('gives null for a shell script', () => {
        expect(programName('sh -c "notetool --new"')).toBeNull();
    });

    it('keeps a quoted program path with a space as one argument', () => {
        expect(programName('"/opt/Note Kit/note tool" %U')).toBe('note tool');
    });

    it('unescapes a backslash inside quotes', () => {
        expect(programName('"/opt/kit/note\\"tool"')).toBe('note"tool');
    });

    it('gives null for no command line', () => {
        expect(programName(null)).toBeNull();
    });

    it('gives null for an empty command line', () => {
        expect(programName('   ')).toBeNull();
    });
});
