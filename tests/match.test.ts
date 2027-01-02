import { describe, expect, it } from 'vitest';

import {
    type AppCandidate,
    matchRanges,
    parseQuery,
    rankApps,
    splitRanges,
    Tier,
    wholeQuery,
} from '../src/lib/match.js';

function app(name: string, extra: Partial<AppCandidate> = {}): AppCandidate {
    return {
        id: `${name.toLowerCase().replaceAll(' ', '-')}.desktop`,
        name,
        keywords: [],
        genericName: null,
        executable: null,
        ...extra,
    };
}

function matchApps(query: string, apps: readonly AppCandidate[], limit: number): AppCandidate[] {
    return rankApps(query, apps, limit).map((ranked) => ranked.app);
}

function names(query: string, apps: readonly AppCandidate[], limit = 8): string[] {
    return matchApps(query, apps, limit).map((candidate) => candidate.name);
}

describe('matchApps ranking', () => {
    it('ranks a name prefix above a word start in the name', () => {
        const apps = [app('Pro Notebook'), app('Notebook Pro')];
        expect(names('note', apps)).toEqual(['Notebook Pro', 'Pro Notebook']);
    });

    it('ranks a word start in the name above a substring of the name', () => {
        const apps = [app('Subnote'), app('Pro Notebook')];
        expect(names('note', apps)).toEqual(['Pro Notebook', 'Subnote']);
    });

    it('ranks a substring of the name above a keyword match', () => {
        const apps = [app('Alpha', { keywords: ['notes'] }), app('Subnote')];
        expect(names('note', apps)).toEqual(['Subnote', 'Alpha']);
    });

    it('ranks a keyword match above an executable match', () => {
        const apps = [
            app('Alpha', { executable: 'notetool' }),
            app('Beta', { keywords: ['notes'] }),
        ];
        expect(names('note', apps)).toEqual(['Beta', 'Alpha']);
    });

    it('matches a keyword that contains the query', () => {
        const apps = [app('Kompas Test App', { keywords: ['launcher', 'search'] })];
        expect(names('earc', apps)).toEqual(['Kompas Test App']);
    });

    it('matches the executable by its program name', () => {
        const apps = [app('Alpha', { executable: '/opt/notekit/bin/alpha-run' })];
        expect(names('alpha-r', apps)).toEqual(['Alpha']);
    });

    it('does not match the directory of the executable', () => {
        const apps = [app('Alpha', { executable: '/opt/notekit/bin/alpha-run' })];
        expect(names('notekit', apps)).toEqual([]);
    });

    it('returns no app that matches nowhere', () => {
        expect(names('zzz', [app('Notebook Pro')])).toEqual([]);
    });
});

describe('matchApps generic name', () => {
    it('matches the generic name', () => {
        const apps = [app('Orbit', { genericName: 'Web Browser' })];
        expect(names('browser', apps)).toEqual(['Orbit']);
    });

    it('ranks a substring of the name above a generic name match', () => {
        const apps = [app('Alpha', { genericName: 'Notes' }), app('Subnote')];
        expect(names('note', apps)).toEqual(['Subnote', 'Alpha']);
    });

    it('ranks a keyword match above a generic name match', () => {
        const apps = [app('Alpha', { genericName: 'Notes' }), app('Beta', { keywords: ['notes'] })];
        expect(names('note', apps)).toEqual(['Beta', 'Alpha']);
    });

    it('ranks a generic name match above an executable match', () => {
        const apps = [
            app('Alpha', { executable: 'notetool' }),
            app('Beta', { genericName: 'Notes' }),
        ];
        expect(names('note', apps)).toEqual(['Beta', 'Alpha']);
    });

    it('ignores accents and case in the generic name', () => {
        expect(names('editeur', [app('Alpha', { genericName: 'Éditeur de Texte' })])).toEqual([
            'Alpha',
        ]);
    });

    it('ignores accents and case in the query against the generic name', () => {
        expect(names('ÉDITEUR', [app('Alpha', { genericName: 'editeur de texte' })])).toEqual([
            'Alpha',
        ]);
    });

    it('returns no app without a generic name for a query outside its other fields', () => {
        expect(names('browser', [app('Orbit', { genericName: null })])).toEqual([]);
    });
});

describe('matchApps folding', () => {
    it('ignores case in the query and the name', () => {
        expect(names('NOTEBOOK', [app('notebook pro')])).toEqual(['notebook pro']);
    });

    it('ignores accents in the name', () => {
        expect(names('cafe', [app('Café Planner')])).toEqual(['Café Planner']);
    });

    it('ignores accents in the query', () => {
        expect(names('café', [app('Cafe Planner')])).toEqual(['Cafe Planner']);
    });

    it('ignores accents and case in keywords', () => {
        expect(names('resume', [app('Alpha', { keywords: ['Résumé'] })])).toEqual(['Alpha']);
    });
});

describe('matchApps query handling', () => {
    it('returns nothing for an empty query', () => {
        expect(names('', [app('Notebook Pro')])).toEqual([]);
    });

    it('returns nothing for a whitespace query', () => {
        expect(names('   ', [app('Notebook Pro')])).toEqual([]);
    });

    it('trims whitespace around the query', () => {
        expect(names('  note  ', [app('Notebook Pro')])).toEqual(['Notebook Pro']);
    });

    it('matches a query that spans two words of the name', () => {
        expect(names('book p', [app('Notebook Pro')])).toEqual(['Notebook Pro']);
    });
});

describe('matchApps limit and ties', () => {
    it('returns at most the limit', () => {
        const apps = [app('Note A'), app('Note B'), app('Note C')];
        expect(names('note', apps, 2)).toEqual(['Note A', 'Note B']);
    });

    it('returns nothing for a limit of zero', () => {
        expect(names('note', [app('Note A')], 0)).toEqual([]);
    });

    it('orders equal tiers by name', () => {
        const apps = [app('Note C'), app('Note A'), app('Note B')];
        expect(names('note', apps)).toEqual(['Note A', 'Note B', 'Note C']);
    });

    it('orders equal tiers by name without regard to accents or case', () => {
        const apps = [app('Note b'), app('Note Á')];
        expect(names('note', apps)).toEqual(['Note Á', 'Note b']);
    });

    it('orders apps with the same name by id', () => {
        const apps = [app('Note', { id: 'b.desktop' }), app('Note', { id: 'a.desktop' })];
        expect(matchApps('note', apps, 8).map((candidate) => candidate.id)).toEqual([
            'a.desktop',
            'b.desktop',
        ]);
    });

    it('does not change the input order', () => {
        const apps = [app('Note B'), app('Note A')];
        matchApps('note', apps, 8);
        expect(apps.map((candidate) => candidate.name)).toEqual(['Note B', 'Note A']);
    });
});

describe('matchApps sparse candidates', () => {
    it('matches the name of an app with no keywords and no executable', () => {
        const apps = [app('Notebook Pro', { keywords: [], executable: null })];
        expect(names('note', apps)).toEqual(['Notebook Pro']);
    });

    it('returns no app with no keywords and no executable for a query outside its name', () => {
        const apps = [app('Notebook Pro', { keywords: [], executable: null })];
        expect(names('zzz', apps)).toEqual([]);
    });

    it('handles an app with an executable and no keywords', () => {
        expect(names('runner', [app('Alpha', { executable: 'runner' })])).toEqual(['Alpha']);
    });
});

describe('matchRanges', () => {
    it('returns the prefix of a name that starts with the query', () => {
        expect(matchRanges('Notebook Pro', 'note')).toEqual([{ start: 0, end: 4 }]);
    });

    it('returns the word start rather than an earlier substring', () => {
        expect(matchRanges('Subnote Notes', 'note')).toEqual([{ start: 8, end: 12 }]);
    });

    it('returns the first occurrence of a substring match', () => {
        expect(matchRanges('Subnote', 'note')).toEqual([{ start: 3, end: 7 }]);
    });

    it('returns the accented letters an unaccented query folds onto', () => {
        expect(matchRanges('Café Lumen', 'cafe')).toEqual([{ start: 0, end: 4 }]);
    });

    it('returns the accented letters for an accented query', () => {
        expect(matchRanges('Cafe Lumen', 'café')).toEqual([{ start: 0, end: 4 }]);
    });

    it('maps back past combining accents that come before the match', () => {
        const name = 'Re\u0301sume\u0301 Draft';
        expect(matchRanges(name, 'draft')).toEqual([{ start: 9, end: 14 }]);
    });

    it('keeps a combining accent with the last matched letter', () => {
        expect(matchRanges('Cafe\u0301 Lumen', 'cafe')).toEqual([{ start: 0, end: 5 }]);
    });

    it('maps back past letters that fold to more than one unit', () => {
        // Each Hangul syllable here decomposes into three jamo under NFD.
        expect(matchRanges('\uD55C\uAE00 Notes', 'notes')).toEqual([{ start: 3, end: 8 }]);
    });

    it('counts a character outside the BMP as two UTF-16 units', () => {
        expect(matchRanges('\u{1F9ED} Notes', 'notes')).toEqual([{ start: 3, end: 8 }]);
    });

    it('trims the query', () => {
        expect(matchRanges('Notebook Pro', '  pro ')).toEqual([{ start: 9, end: 12 }]);
    });

    it('returns nothing for a blank query', () => {
        expect(matchRanges('Notebook Pro', '   ')).toEqual([]);
    });

    it('returns nothing in the name of an app that matched on a keyword', () => {
        const alpha = app('Alpha', { keywords: ['notes'] });
        expect(names('note', [alpha])).toEqual(['Alpha']);
        expect(matchRanges(alpha.name, 'note')).toEqual([]);
    });

    it('returns nothing in the name of an app that matched on its generic name', () => {
        const alpha = app('Alpha', { genericName: 'Note Taker' });
        expect(names('note', [alpha])).toEqual(['Alpha']);
        expect(matchRanges(alpha.name, 'note')).toEqual([]);
    });

    it('returns nothing in the name of an app that matched on its program name', () => {
        const alpha = app('Alpha', { executable: 'notetool' });
        expect(names('note', [alpha])).toEqual(['Alpha']);
        expect(matchRanges(alpha.name, 'note')).toEqual([]);
    });
});

describe('splitRanges', () => {
    it('returns the whole text as one unmatched piece without ranges', () => {
        expect(splitRanges('Notebook', [])).toEqual([{ text: 'Notebook', matched: false }]);
    });

    it('cuts the text before, inside and after a range', () => {
        expect(splitRanges('Pro Notebook Plus', [{ start: 4, end: 8 }])).toEqual([
            { text: 'Pro ', matched: false },
            { text: 'Note', matched: true },
            { text: 'book Plus', matched: false },
        ]);
    });

    it('returns a range that covers the whole text as one matched piece', () => {
        expect(splitRanges('Note', [{ start: 0, end: 4 }])).toEqual([
            { text: 'Note', matched: true },
        ]);
    });

    it('keeps markup characters as plain text for the caller to escape', () => {
        expect(splitRanges('<b> & Notes', [{ start: 6, end: 11 }])).toEqual([
            { text: '<b> & ', matched: false },
            { text: 'Notes', matched: true },
        ]);
    });
});

describe('rankApps', () => {
    it('gives each app the tier of its best match, in the order of matchApps', () => {
        const apps = [
            app('Subnote'),
            app('Pro Notebook'),
            app('Notebook'),
            app('Pad', { keywords: ['note'] }),
        ];
        expect(rankApps('note', apps, 8).map(({ app: found, tier }) => [found.name, tier])).toEqual(
            [
                ['Notebook', Tier.NamePrefix],
                ['Pro Notebook', Tier.NameWordStart],
                ['Subnote', Tier.NameSubstring],
                ['Pad', Tier.Keyword],
            ],
        );
    });

    it('returns nothing for an empty query', () => {
        expect(rankApps('  ', [app('Notebook')], 8)).toEqual([]);
    });
});

function tiers(query: string, apps: readonly AppCandidate[]): [string, Tier][] {
    return rankApps(query, apps, 8).map(({ app: found, tier }) => [found.name, tier]);
}

describe('parseQuery', () => {
    it('folds, trims and splits at white space', () => {
        expect(parseQuery('  Café \t  Lumen ')).toEqual({
            whole: 'cafe \t  lumen',
            words: ['cafe', 'lumen'],
        });
    });

    it('counts a repeated word once', () => {
        expect(parseQuery('note NOTE nóte').words).toEqual(['note']);
    });

    it('gives a query of one word no words', () => {
        expect(parseQuery(' note ').words).toEqual([]);
    });
});

describe('rankApps word by word', () => {
    it('matches words in any order', () => {
        expect(tiers('writer office', [app('LibreOffice Writer')])).toEqual([
            ['LibreOffice Writer', Tier.NameWords],
        ]);
    });

    it('ranks words that each start a word of the name as word starts', () => {
        expect(tiers('wri lib', [app('LibreOffice Writer')])).toEqual([
            ['LibreOffice Writer', Tier.NameWordStarts],
        ]);
    });

    it('matches partial words inside the name', () => {
        expect(tiers('rite ffice', [app('LibreOffice Writer')])).toEqual([
            ['LibreOffice Writer', Tier.NameWords],
        ]);
    });

    it('matches words spread over the fields', () => {
        const orbit = app('Orbit', {
            keywords: ['internet'],
            genericName: 'Web Browser',
            executable: '/opt/invented/orbit-run',
        });
        expect(tiers('browser internet orbit-run', [orbit])).toEqual([['Orbit', Tier.FieldWords]]);
    });

    it('ignores accents in words and fields', () => {
        const apps = [app('Éditeur Lumière'), app('Alpha', { keywords: ['Résumé', 'Café'] })];
        expect(tiers('lumiere editeur', apps)).toEqual([['Éditeur Lumière', Tier.NameWordStarts]]);
        expect(tiers('cafe résumé', apps)).toEqual([['Alpha', Tier.FieldWords]]);
    });

    it('matches a repeated word as one', () => {
        expect(tiers('note note', [app('Notebook')])).toEqual([['Notebook', Tier.NameWordStarts]]);
    });

    it('ignores extra spaces', () => {
        expect(tiers('  writer    libre  ', [app('LibreOffice Writer')])).toEqual([
            ['LibreOffice Writer', Tier.NameWordStarts],
        ]);
    });

    it('returns no app when one word is missing', () => {
        const apps = [app('LibreOffice Writer', { keywords: ['text'] })];
        expect(tiers('writer zzz', apps)).toEqual([]);
        expect(tiers('text zzz', apps)).toEqual([]);
    });

    it('ranks a whole match above a word match', () => {
        const apps = [app('Pro Notebook'), app('Zed', { executable: 'notebook pro' })];
        expect(tiers('notebook pro', apps)).toEqual([
            ['Zed', Tier.Executable],
            ['Pro Notebook', Tier.NameWordStarts],
        ]);
    });

    it('orders the word tiers and then by name', () => {
        const apps = [
            app('Alpha', { keywords: ['pad', 'note'] }),
            app('Subnote Keypad'),
            app('Pad of Notes'),
            app('Big Pad of Notes'),
        ];
        expect(tiers('note pad', apps)).toEqual([
            ['Big Pad of Notes', Tier.NameWordStarts],
            ['Pad of Notes', Tier.NameWordStarts],
            ['Subnote Keypad', Tier.NameWords],
            ['Alpha', Tier.FieldWords],
        ]);
    });
});

describe('matchRanges word by word', () => {
    it('marks each word, in the order of the name', () => {
        expect(matchRanges('Kompas Test App', 'app test')).toEqual([
            { start: 7, end: 11 },
            { start: 12, end: 15 },
        ]);
    });

    it('merges overlapping words', () => {
        expect(matchRanges('LibreOffice Writer', 'office off')).toEqual([{ start: 5, end: 11 }]);
    });

    it('merges touching words', () => {
        expect(matchRanges('Notebook', 'book note')).toEqual([{ start: 0, end: 8 }]);
    });

    it('marks a whole match as one range', () => {
        expect(matchRanges('Kompas Test App', 'test app')).toEqual([{ start: 7, end: 15 }]);
    });

    it('marks the words the name holds when others match elsewhere', () => {
        expect(matchRanges('Orbit', 'browser orbit')).toEqual([{ start: 0, end: 5 }]);
    });

    it('maps each word back past accents and lengthening characters', () => {
        const name = '\u0130d \uD55C Cafe\u0301 \u{1F9ED} Notes';
        expect(matchRanges(name, 'notes cafe id')).toEqual([
            { start: 0, end: 2 },
            { start: 5, end: 10 },
            { start: 14, end: 19 },
        ]);
    });

    it('marks no single word for a query of whole text only', () => {
        expect(matchRanges('Kompas Test App', wholeQuery('app test'))).toEqual([]);
        expect(matchRanges('Kompas Test App', wholeQuery(' Test '))).toEqual([
            { start: 7, end: 11 },
        ]);
    });
});

describe('rankApps by use', () => {
    const apps = [app('Note Amber'), app('Note Birch'), app('Note Cedar'), app('A Note')];
    const used = (query: string, order: readonly string[]): string[] => {
        const use = new Map(order.map((name, place) => [app(name).id, place]));
        return rankApps(query, apps, 8, use).map(({ app: found }) => found.name);
    };

    it('puts the apps of one tier in the order of use, then the ones without by name', () => {
        expect(used('note', ['Note Cedar', 'Note Birch'])).toEqual([
            'Note Cedar',
            'Note Birch',
            'Note Amber',
            'A Note',
        ]);
    });

    it('never lifts an app above a better tier', () => {
        expect(used('note', ['A Note'])[0]).toBe('Note Amber');
    });
});
