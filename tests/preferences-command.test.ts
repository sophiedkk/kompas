import { describe, expect, it } from 'vitest';

import { recordsPick } from '../src/lib/actions.js';
import { type CommandCandidate, rankCommands } from '../src/lib/commands.js';
import { rankApps, Tier } from '../src/lib/match.js';
import { arrange, type Placed } from '../src/lib/merge.js';

// The words of src/commands/preferences.ts, which imports GNOME modules.
const PREFERENCES: CommandCandidate = {
    id: 'preferences',
    name: 'Kompas Preferences',
    englishName: 'Kompas Preferences',
    keywords: ['settings', 'preferences'],
};

function tierFor(query: string, command = PREFERENCES): Tier | undefined {
    return rankCommands(query, [command], 8)[0]?.tier;
}

describe('the preferences command', () => {
    it('matches "kompas" by the start of its name', () => {
        expect(tierFor('kompas')).toBe(Tier.NamePrefix);
    });

    it('matches "preferences" by a later word of its name', () => {
        expect(tierFor('preferences')).toBe(Tier.NameWordStart);
    });

    it('matches "settings" by its keyword', () => {
        expect(tierFor('settings')).toBe(Tier.Keyword);
    });

    it('matches the English words while the translated ones show', () => {
        const dutch = {
            ...PREFERENCES,
            name: 'Kompas-voorkeuren',
            keywords: ['instellingen', 'voorkeuren', 'settings', 'preferences'],
        };
        expect(tierFor('preferences', dutch)).toBe(Tier.NameWordStart);
        expect(tierFor('instellingen', dutch)).toBe(Tier.Keyword);
    });

    it('lists after an app whose name starts with "settings"', () => {
        const app = { id: 'settings.desktop', name: 'Settings Sample' };
        const apps = rankApps(
            'settings',
            [{ ...app, keywords: [], genericName: null, executable: null }],
            8,
        ).map(({ tier }): Placed<{ id: string }> => ({ item: app, at: { kind: 'match', tier } }));
        const commands = rankCommands('settings', [PREFERENCES], 8).map(
            ({ command, tier }): Placed<{ id: string }> => ({
                item: command,
                at: { kind: 'match', tier },
            }),
        );
        // The apps come first in extension.ts, so the order here holds the tier, not the tie.
        const { local } = arrange([commands, apps]);
        expect(local.map((item) => item.id)).toEqual(['settings.desktop', 'preferences']);
    });

    it('records a pick for Open', () => {
        expect(recordsPick('open')).toBe(true);
    });
});
