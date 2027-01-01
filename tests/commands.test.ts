import { describe, expect, it } from 'vitest';

import {
    badgeOf,
    type CommandCandidate,
    rankCommands,
    secondLineOf,
    splitKeywords,
} from '../src/lib/commands.js';
import { Tier } from '../src/lib/match.js';

function command(
    id: string,
    name: string,
    extra: Partial<CommandCandidate> = {},
): CommandCandidate {
    return { id, name, englishName: name, keywords: [], ...extra };
}

function ids(query: string, commands: readonly CommandCandidate[], limit = 8): string[] {
    return rankCommands(query, commands, limit).map(({ command: found }) => found.id);
}

const DARK = command('dark-style', 'Dark Style', {
    keywords: ['dark mode', 'night', 'theme', 'appearance'],
});

describe('splitKeywords', () => {
    it('splits a list at the semicolons', () => {
        expect(splitKeywords('dark mode;night;theme')).toEqual(['dark mode', 'night', 'theme']);
    });

    it('drops the empty word after a trailing semicolon', () => {
        expect(splitKeywords('night;theme;')).toEqual(['night', 'theme']);
    });

    it('trims each word and drops a blank one', () => {
        expect(splitKeywords(' night ; ;theme')).toEqual(['night', 'theme']);
    });

    it('gives no words for an empty string', () => {
        expect(splitKeywords('')).toEqual([]);
    });
});

describe('rankCommands', () => {
    it('matches the start of the name', () => {
        expect(rankCommands('dark', [DARK], 8)).toEqual([{ command: DARK, tier: Tier.NamePrefix }]);
    });

    it('matches the start of a later word of the name', () => {
        expect(rankCommands('style', [DARK], 8)[0]?.tier).toBe(Tier.NameWordStart);
    });

    it('matches inside a word of the name', () => {
        expect(rankCommands('ark', [DARK], 8)[0]?.tier).toBe(Tier.NameSubstring);
    });

    it('matches a keyword', () => {
        expect(rankCommands('night', [DARK], 8)[0]?.tier).toBe(Tier.Keyword);
    });

    it('matches a keyword of more than one word', () => {
        expect(ids('mode', [DARK])).toEqual(['dark-style']);
    });

    it('lists nothing for a query that matches neither', () => {
        expect(ids('wifi', [DARK])).toEqual([]);
    });

    it('lists nothing for an empty query', () => {
        expect(ids('', [DARK])).toEqual([]);
    });

    it('lists nothing for a query of spaces', () => {
        expect(ids('   ', [DARK])).toEqual([]);
    });

    it('folds case and accents in the query and the name', () => {
        const dutch = command('dark-style', 'Donkere stijl', { englishName: 'Dark Style' });
        expect(ids('DÓNKERE', [dutch])).toEqual(['dark-style']);
    });

    it('matches the English name while the translated one shows', () => {
        const dutch = command('dark-style', 'Donkere stijl', { englishName: 'Dark Style' });
        expect(rankCommands('dark', [dutch], 8)).toEqual([
            { command: dutch, tier: Tier.NamePrefix },
        ]);
    });

    it('matches the English keywords beside the translated ones', () => {
        const dutch = command('dark-style', 'Donkere stijl', {
            englishName: 'Dark Style',
            keywords: ['nacht', 'night'],
        });
        expect(ids('night', [dutch])).toEqual(['dark-style']);
        expect(ids('nacht', [dutch])).toEqual(['dark-style']);
    });

    it('takes the better tier of the translated and the English name', () => {
        const mixed = command('dark-style', 'Night dark', { englishName: 'Dark Style' });
        expect(rankCommands('dark', [mixed], 8)[0]?.tier).toBe(Tier.NamePrefix);
    });

    it('lists a command once when both of its names match', () => {
        const both = command('dark-style', 'Dark Style', { englishName: 'Dark Style' });
        expect(ids('dark', [both])).toEqual(['dark-style']);
    });

    it('ranks by tier before the name', () => {
        const zebra = command('zebra', 'Zebra dark');
        const alpha = command('alpha', 'Alpha', { keywords: ['dark'] });
        const prefix = command('prefix', 'Darkroom');
        expect(ids('dark', [alpha, zebra, prefix])).toEqual(['prefix', 'zebra', 'alpha']);
    });

    it('orders a tier by folded name', () => {
        const eclair = command('b', 'Éclair dark');
        const apple = command('a', 'Apple dark');
        expect(ids('dark', [eclair, apple])).toEqual(['a', 'b']);
    });

    it('orders equal names by id', () => {
        const second = command('second', 'Same dark');
        const first = command('first', 'Same dark');
        expect(ids('dark', [second, first])).toEqual(['first', 'second']);
    });

    it('cuts the list to the limit', () => {
        const all = ['a', 'b', 'c'].map((id) => command(id, `Dark ${id}`));
        expect(ids('dark', all, 2)).toEqual(['a', 'b']);
    });

    it('lists nothing for a limit below one', () => {
        expect(ids('dark', [DARK], -1)).toEqual([]);
    });

    it('lists nothing when there are no commands', () => {
        expect(ids('dark', [])).toEqual([]);
    });
});

describe('badgeOf', () => {
    it('shows On for a command that is on', () => {
        expect(badgeOf('on')).toBe('on');
    });

    it('shows Off for a command that is off', () => {
        expect(badgeOf('off')).toBe('off');
    });

    it('shows Blocked for a command that a switch holds', () => {
        expect(badgeOf('blocked')).toBe('blocked');
    });

    it('shows no badge for a command without a state', () => {
        expect(badgeOf('none')).toBeNull();
    });
});

describe('secondLineOf', () => {
    it('names Turn off for a command that is on', () => {
        expect(secondLineOf('on')).toBe('turn-off');
    });

    it('names Turn on for a command that is off', () => {
        expect(secondLineOf('off')).toBe('turn-on');
    });

    it('names the switch for a blocked command', () => {
        expect(secondLineOf('blocked')).toBe('show-block');
    });

    it('names Open for a command without a state', () => {
        expect(secondLineOf('none')).toBe('open');
    });
});

describe('rankCommands word by word', () => {
    it('matches the words of a name in any order', () => {
        expect(rankCommands('style dark', [DARK], 8)[0]?.tier).toBe(Tier.NameWordStarts);
    });

    it('matches words spread over the name and the keywords', () => {
        expect(rankCommands('theme dark', [DARK], 8)[0]?.tier).toBe(Tier.FieldWords);
    });

    it('matches the words of the English name', () => {
        const dark = command('dark-style', 'Donkere stijl', { englishName: 'Dark Style' });
        expect(rankCommands('style dark', [dark], 8)[0]?.tier).toBe(Tier.NameWordStarts);
    });
});
