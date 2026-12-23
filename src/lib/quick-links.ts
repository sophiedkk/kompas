import { type AppCandidate, fold, rankApps, type Tier } from './match.js';
import type { AddressParts } from './web-search.js';

/** A quick link: a name, an address and a keyword, which is empty when it has none. */
export interface QuickLink {
    readonly name: string;
    readonly keyword: string;
    readonly address: string;
}

/** A link as the setting stores it, `(name, keyword, address)`. */
export type LinkEntry = [name: string, keyword: string, address: string];

/** What is wrong with each field of a link, or null for a field that is fine. */
export interface LinkProblems {
    readonly name: 'empty' | null;
    readonly keyword: 'word' | 'taken' | null;
    readonly address: 'placeholder-twice' | 'not-web' | 'invalid' | 'taken' | null;
}

/** The links of the setting that hold the rules, and how many do not. */
export interface ReadLinks {
    readonly links: readonly QuickLink[];
    readonly skipped: number;
}

/** A query behind the `!` prefix: the keyword typed and the text after it, trimmed. */
export interface Prefixed {
    readonly keyword: string;
    readonly text: string;
}

/** A link that matched by name, with the tier of the match. */
export interface RankedLink {
    readonly link: QuickLink;
    readonly tier: Tier;
}

const PLACEHOLDER = '%s';
const PREFIX = '!';
// Stands in for typed text when an address is checked.
const SAMPLE = 'kompas';

function isEntry(value: unknown): value is LinkEntry {
    return (
        Array.isArray(value) &&
        value.length === 3 &&
        value.every((field) => typeof field === 'string')
    );
}

/** Narrows the unpacked `a(sss)` value of the setting. */
export function parseEntries(value: unknown): QuickLink[] {
    if (!Array.isArray(value) || !value.every(isEntry))
        throw new Error('the quick links are not a list of three texts each');
    return value.map(([name, keyword, address]) => ({ name, keyword, address }));
}

export function toEntry(link: QuickLink): LinkEntry {
    return [link.name, link.keyword, link.address];
}

function keywordProblem(keyword: string, others: readonly QuickLink[]): LinkProblems['keyword'] {
    if (keyword === '') return null;
    const folded = fold(keyword);
    // A word of combining marks alone folds to nothing, and would answer to no keyword at all.
    if (folded === '' || /[\s!]/u.test(keyword)) return 'word';
    return others.some((other) => fold(other.keyword) === folded) ? 'taken' : null;
}

function isWeb(address: string, parts: AddressParts): boolean {
    const scheme = parts.scheme(address);
    return scheme === 'http' || scheme === 'https';
}

function addressProblem(
    address: string,
    others: readonly QuickLink[],
    parts: AddressParts,
): LinkProblems['address'] {
    const pieces = address.split(PLACEHOLDER);
    if (pieces.length > 2) return 'placeholder-twice';
    if (pieces.length === 2) {
        if (![SAMPLE, ''].every((text) => isWeb(pieces.join(text), parts))) return 'not-web';
    } else if (parts.scheme(address) === null) {
        return 'invalid';
    }
    return others.some((other) => other.address === address) ? 'taken' : null;
}

/**
 * The rules of docs/architecture.md section 10.7 for `link` beside `others`, the other links.
 */
export function checkLink(
    link: QuickLink,
    others: readonly QuickLink[],
    parts: AddressParts,
): LinkProblems {
    return {
        name: link.name.trim() === '' ? 'empty' : null,
        keyword: keywordProblem(link.keyword, others),
        address: addressProblem(link.address, others, parts),
    };
}

export function hasProblems(problems: LinkProblems): boolean {
    return problems.name !== null || problems.keyword !== null || problems.address !== null;
}

/**
 * Keeps the links that hold the rules, in their order. A keyword or address two links share
 * stays with the first one that is valid.
 */
export function readLinks(entries: readonly QuickLink[], parts: AddressParts): ReadLinks {
    const links: QuickLink[] = [];
    for (const entry of entries) {
        if (!hasProblems(checkLink(entry, links, parts))) links.push(entry);
    }
    return { links, skipped: entries.length - links.length };
}

/**
 * The list with `next` in place of `original`. A null `original` adds `next`, and a null `next`
 * removes `original`. When `original` is no longer listed, `next` is added.
 */
export function changeLinks(
    links: readonly QuickLink[],
    original: QuickLink | null,
    next: QuickLink | null,
): QuickLink[] {
    const changed = [...links];
    const found =
        original === null
            ? -1
            : changed.findIndex(
                  (link) =>
                      link.name === original.name &&
                      link.keyword === original.keyword &&
                      link.address === original.address,
              );
    const added = next === null ? [] : [next];
    if (found === -1) return [...changed, ...added];
    changed.splice(found, 1, ...added);
    return changed;
}

/** Reads a query that starts with `!`, or null for any other. */
export function parsePrefixed(query: string): Prefixed | null {
    const typed = query.trimStart();
    if (!typed.startsWith(PREFIX)) return null;
    const rest = typed.slice(PREFIX.length);
    const space = rest.search(/\s/u);
    if (space === -1) return { keyword: rest, text: '' };
    return { keyword: rest.slice(0, space), text: rest.slice(space).trim() };
}

/** The link that searches for text after `keyword`: it has that keyword and `%s`. */
export function searchLinkFor(keyword: string, links: readonly QuickLink[]): QuickLink | null {
    const folded = fold(keyword);
    if (folded === '') return null;
    return (
        links.find((link) => fold(link.keyword) === folded && link.address.includes(PLACEHOLDER)) ??
        null
    );
}

/** The links whose keyword starts with `start`, sorted by keyword. */
export function linksByKeyword(start: string, links: readonly QuickLink[]): QuickLink[] {
    const folded = fold(start);
    return links
        .filter((link) => link.keyword !== '' && fold(link.keyword).startsWith(folded))
        .sort((a, b) => (fold(a.keyword) < fold(b.keyword) ? -1 : 1));
}

/** The links whose name matches `query`, best first, by the name tiers of section 6.1. */
export function rankLinks(query: string, links: readonly QuickLink[]): RankedLink[] {
    const candidates: AppCandidate[] = links.map((link, index) => ({
        id: String(index),
        name: link.name,
        keywords: [],
        genericName: null,
        executable: null,
    }));
    return rankApps(query, candidates, Infinity).flatMap(({ app, tier }) => {
        const link = links[Number(app.id)];
        return link === undefined ? [] : [{ link, tier }];
    });
}

/** The address Kompas opens: the link's, with the encoded `text` in place of `%s`. */
export function linkAddress(link: QuickLink, text: string, parts: AddressParts): string {
    return link.address.split(PLACEHOLDER).join(parts.escape(text));
}

/**
 * The search row's text: `sentence` with the name in place of `%1$s` and the text in place of
 * `%2$s`, which a translation may put in either order. It stays one line, as a row is.
 */
export function linkSearchLabel(sentence: string, name: string, text: string): string {
    const values = [name, text].map((value) => value.trim().replace(/\s+/g, ' '));
    // One pass with a function, so a `$` or `%2$s` in a value stays as it was typed.
    return sentence.replace(
        /%([12])\$s/g,
        (placeholder, position: string) => values[Number(position) - 1] ?? placeholder,
    );
}
