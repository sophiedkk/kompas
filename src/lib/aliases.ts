import { foldQuery } from './history.js';
import { changeList, insertAt } from './list-change.js';
import { fold } from './match.js';

/** Your own short name for one result, with the name of that result. */
export interface Alias {
    readonly alias: string;
    readonly id: string;
    readonly name: string;
}

/** How Undo of a removed alias goes. */
export type AliasUndo =
    | { readonly kind: 'restore'; readonly aliases: readonly Alias[] }
    /** The result has a new alias meanwhile, which stays. */
    | { readonly kind: 'replaced' }
    /** The alias is the one of `holder`'s result by now, which keeps it. */
    | { readonly kind: 'taken'; readonly holder: Alias };

/** An alias as the setting stores it, `(alias, result id, name)`. */
export type AliasEntry = [alias: string, id: string, name: string];

/** What is wrong with an alias and with its result id, or null for one that is fine. */
export interface AliasProblems {
    readonly alias: 'empty' | 'too-long' | 'spaces' | 'letter' | 'taken' | null;
    readonly id: 'empty' | 'taken' | null;
}

/** The aliases of the setting that hold the rules, and how many do not. */
export interface ReadAliases {
    readonly aliases: readonly Alias[];
    readonly skipped: number;
}

// NOTE: docs/architecture.md section 10.10 sets this limit. No specification governs it:
// our own design.
export const ALIAS_LIMIT = 32;

function isEntry(value: unknown): value is AliasEntry {
    return (
        Array.isArray(value) &&
        value.length === 3 &&
        value.every((field) => typeof field === 'string')
    );
}

/** Narrows the unpacked `a(sss)` value of the setting. */
export function parseAliasEntries(value: unknown): Alias[] {
    if (!Array.isArray(value) || !value.every(isEntry))
        throw new Error('the aliases are not a list of three texts each');
    return value.map(([alias, id, name]) => ({ alias, id, name }));
}

export function toAliasEntry({ alias, id, name }: Alias): AliasEntry {
    return [alias, id, name];
}

function textProblem(alias: string, others: readonly Alias[]): AliasProblems['alias'] {
    if (alias === '') return 'empty';
    // In code points, so a character outside the BMP counts once.
    if (Array.from(alias).length > ALIAS_LIMIT) return 'too-long';
    if (alias.trim() !== alias) return 'spaces';
    if (!/^\p{L}/u.test(alias)) return 'letter';
    const folded = fold(alias);
    return others.some((other) => fold(other.alias) === folded) ? 'taken' : null;
}

function idProblem(id: string, others: readonly Alias[]): AliasProblems['id'] {
    if (id === '') return 'empty';
    return others.some((other) => other.id === id) ? 'taken' : null;
}

/** The rules of docs/architecture.md section 10.10 for `entry` beside `others`. */
export function checkAlias(entry: Alias, others: readonly Alias[]): AliasProblems {
    return { alias: textProblem(entry.alias, others), id: idProblem(entry.id, others) };
}

/** Keeps the aliases that hold the rules, in their order. */
export function readAliases(entries: readonly Alias[]): ReadAliases {
    const aliases: Alias[] = [];
    for (const entry of entries) {
        const problems = checkAlias(entry, aliases);
        if (problems.alias === null && problems.id === null) aliases.push(entry);
    }
    return { aliases, skipped: entries.length - aliases.length };
}

/** The alias that the whole of `query` is, folded as section 6.1 folds, or null. */
export function matchAlias(query: string, aliases: readonly Alias[]): Alias | null {
    const typed = foldQuery(query);
    return aliases.find((entry) => fold(entry.alias) === typed) ?? null;
}

/** The entry the preferences change for the result `id`: the one Kompas uses, else any. */
export function aliasOf(entries: readonly Alias[], id: string): Alias | null {
    const used = readAliases(entries).aliases.find((entry) => entry.id === id);
    return used ?? entries.find((entry) => entry.id === id) ?? null;
}

function sameAlias(a: Alias, b: Alias): boolean {
    return a.alias === b.alias && a.id === b.id && a.name === b.name;
}

/**
 * The list after a change, as `changeList` makes it. A saved alias is the only one of its
 * result, so a change also drops the other entries with its id.
 */
export function changeAliases(
    entries: readonly Alias[],
    original: Alias | null,
    next: Alias | null,
): Alias[] {
    const changed = changeList(entries, original, next, sameAlias);
    if (next === null) return changed;
    return changed.filter((entry) => entry === next || entry.id !== next.id);
}

/**
 * How `removed` comes back in `entries`, which held `before` when it was removed. It never takes
 * the place of an alias in use. One that was not in use comes back all the same.
 */
export function restoreAlias(
    entries: readonly Alias[],
    before: readonly Alias[],
    removed: Alias,
): AliasUndo {
    const used = readAliases(entries).aliases;
    const replaced = used.some((entry) => entry.id === removed.id);
    const holder = used.find((entry) => fold(entry.alias) === fold(removed.alias));
    if (!replaced && holder === undefined) {
        const index = before.findIndex((entry) => sameAlias(entry, removed));
        return { kind: 'restore', aliases: insertAt(entries, index, removed) };
    }
    // At the end an entry that was not in use stays out of use.
    if (!readAliases(before).aliases.some((entry) => sameAlias(entry, removed)))
        return { kind: 'restore', aliases: [...entries, removed] };
    return replaced || holder === undefined ? { kind: 'replaced' } : { kind: 'taken', holder };
}
