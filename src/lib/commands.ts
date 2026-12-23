import { actionsFor, type CommandAction, type CommandState, type PowerAction } from './actions.js';
import { fold, type RankedApp, rankApps, type Tier } from './match.js';

/** What the ranking needs to know about a command (docs/architecture.md section 10.1). */
export interface CommandCandidate {
    readonly id: string;
    /** The translated name, which the row shows. */
    readonly name: string;
    /** The English name, which matches in every language. */
    readonly englishName: string;
    /** The translated and the English keywords. */
    readonly keywords: readonly string[];
}

/** A command that matched, with the tier of its best match. */
export interface RankedCommand<T extends CommandCandidate> {
    readonly command: T;
    readonly tier: Tier;
}

/**
 * Splits a keyword string, words separated by semicolons as in a desktop file's `Keywords`
 * key, into its words. Empty words, such as the one after a trailing semicolon, are dropped.
 * The translators' strings hold no escaped semicolon, so none is read.
 */
export function splitKeywords(list: string): string[] {
    return list
        .split(';')
        .map((word) => word.trim())
        .filter((word) => word !== '');
}

function compare<T extends CommandCandidate>(a: RankedCommand<T>, b: RankedCommand<T>): number {
    if (a.tier !== b.tier) return a.tier - b.tier;
    const aName = fold(a.command.name);
    const bName = fold(b.command.name);
    if (aName !== bName) return aName < bName ? -1 : 1;
    if (a.command.id === b.command.id) return 0;
    return a.command.id < b.command.id ? -1 : 1;
}

function asApp(id: string, name: string, keywords: readonly string[]) {
    return { id, name, keywords, genericName: null, executable: null };
}

/**
 * The commands that match `query`, best first, at most `limit`. A command matches by the name
 * and keyword tiers of section 6.1 (`rankApps`), on its translated name or its English one, and
 * takes the better tier. A tier sorts by folded name, then id, so the order is deterministic
 * (section 8.1).
 */
export function rankCommands<T extends CommandCandidate>(
    query: string,
    commands: readonly T[],
    limit: number,
): RankedCommand<T>[] {
    const byId = new Map(commands.map((command) => [command.id, command]));
    const candidates = commands.flatMap((command) => [
        asApp(command.id, command.name, command.keywords),
        asApp(command.id, command.englishName, command.keywords),
    ]);
    const best = new Map<string, RankedApp>();
    // rankApps sorts by tier, so the first match of a command is its best.
    for (const ranked of rankApps(query, candidates, Infinity)) {
        if (!best.has(ranked.app.id)) best.set(ranked.app.id, ranked);
    }
    const matched = [...best.values()].flatMap(({ app, tier }) => {
        const command = byId.get(app.id);
        return command === undefined ? [] : [{ command, tier }];
    });
    return matched.sort(compare).slice(0, Math.max(0, limit));
}

/** The badge a command row shows at its end, or null for a command without a state. */
export function badgeOf(state: CommandState): 'on' | 'off' | 'blocked' | null {
    switch (state) {
        case 'on':
        case 'off':
        case 'blocked':
            return state;
        case 'none':
            return null;
    }
}

/**
 * The action the second line names and Enter runs, or null when the command offers none
 * (docs/architecture.md section 10.1).
 */
export function secondLineOf(state: CommandState, ownAction?: PowerAction): CommandAction | null {
    return actionsFor({ kind: 'command', state, ownAction })[0] ?? null;
}
