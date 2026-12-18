import { describe, expect, it } from 'vitest';

import type { Binding } from '../src/lib/accelerator.js';
import { type BindingSets, findClashLabels } from '../src/lib/shortcut-check.js';

const OWN = ['<Super>slash'];
const GNOME: Binding = {
    source: 'org.gnome.shell.keybindings toggle-overview',
    accelerators: ['<Super>slash'],
    label: 'Show the overview',
};
const EXTENSION: Binding = {
    source: 'extension tiles@example.invalid',
    accelerators: ['<Mod4>slash'],
    label: 'Example Tiles',
};
const PORTAL: Binding = {
    source: 'app org.example.Recorder shortcut start',
    accelerators: ['<super>slash'],
    label: 'org.example.Recorder',
};

function sets(changes: Partial<BindingSets>): BindingSets {
    return {
        gnome: () => [],
        extensions: () => Promise.resolve([]),
        portal: () => [],
        ...changes,
    };
}

function noReport(): void {
    throw new Error('nothing should be reported');
}

describe('findClashLabels', () => {
    it('reports a clash with a GNOME shortcut', async () => {
        expect(await findClashLabels(OWN, sets({ gnome: () => [GNOME] }), noReport)).toEqual([
            'Show the overview',
        ]);
    });

    it('reports a clash with another extension', async () => {
        expect(
            await findClashLabels(
                OWN,
                sets({ extensions: () => Promise.resolve([EXTENSION]) }),
                noReport,
            ),
        ).toEqual(['Example Tiles']);
    });

    it('reports a clash with an app portal shortcut', async () => {
        expect(await findClashLabels(OWN, sets({ portal: () => [PORTAL] }), noReport)).toEqual([
            'org.example.Recorder',
        ]);
    });

    it('lists the sets in the order GNOME, extensions, apps', async () => {
        expect(
            await findClashLabels(
                OWN,
                sets({
                    gnome: () => [GNOME],
                    extensions: () => Promise.resolve([EXTENSION]),
                    portal: () => [PORTAL],
                }),
                noReport,
            ),
        ).toEqual(['Show the overview', 'Example Tiles', 'org.example.Recorder']);
    });

    it('reports nothing for a free keystroke', async () => {
        expect(
            await findClashLabels(['<Super>k'], sets({ gnome: () => [GNOME] }), noReport),
        ).toEqual([]);
    });

    it('still checks the other sets when ListExtensions fails', async () => {
        const reports: string[] = [];
        const labels = await findClashLabels(
            OWN,
            sets({
                gnome: () => [GNOME],
                extensions: () => Promise.reject(new Error('invented bus failure')),
                portal: () => [PORTAL],
            }),
            (line) => reports.push(line),
        );
        expect(labels).toEqual(['Show the overview', 'org.example.Recorder']);
        expect(reports).toEqual([expect.stringMatching(/^extension shortcuts failed: Error/)]);
    });

    it('leaves the error message out of the report', async () => {
        const reports: string[] = [];
        await findClashLabels(
            OWN,
            sets({ extensions: () => Promise.reject(new Error('invented bus failure')) }),
            (line) => reports.push(line),
        );
        expect(reports.join('\n')).not.toContain('invented bus failure');
    });

    it('still checks the other sets when reading the GNOME schemas throws', async () => {
        const reports: string[] = [];
        const labels = await findClashLabels(
            OWN,
            sets({
                gnome: () => {
                    throw new Error('invented schema failure');
                },
                portal: () => [PORTAL],
            }),
            (line) => reports.push(line),
        );
        expect(labels).toEqual(['org.example.Recorder']);
        expect(reports).toEqual([expect.stringMatching(/^GNOME shortcuts failed: Error/)]);
    });

    it('still checks the other sets when reading the portal shortcuts throws', async () => {
        const reports: string[] = [];
        const labels = await findClashLabels(
            OWN,
            sets({
                gnome: () => [GNOME],
                portal: () => {
                    throw new Error('invented portal failure');
                },
            }),
            (line) => reports.push(line),
        );
        expect(labels).toEqual(['Show the overview']);
        expect(reports).toEqual([expect.stringMatching(/^app shortcuts failed: Error/)]);
    });
});
