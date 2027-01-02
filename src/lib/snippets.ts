import { displayName } from './display-name.js';
import { changeList } from './list-change.js';
import { rankNamed, type Tier } from './match.js';

/** A saved piece of text; the id keeps its history when its name or text changes. */
export interface Snippet {
    readonly id: string;
    readonly name: string;
    readonly text: string;
}

/** A snippet as the setting stores it, `(id, name, text)`. */
export type SnippetEntry = [id: string, name: string, text: string];

/** What is wrong with each field of a snippet, or null for a field that is fine. */
export interface SnippetProblems {
    readonly id: 'empty' | 'taken' | null;
    readonly name: 'empty' | 'lines' | null;
    readonly text: 'empty' | 'too-long' | null;
}

/** The snippets of the setting that hold the rules, and how many do not. */
export interface ReadSnippets {
    readonly snippets: readonly Snippet[];
    readonly skipped: number;
}

/** A snippet that matched by name, with the tier of the match. */
export interface RankedSnippet {
    readonly snippet: Snippet;
    readonly tier: Tier;
}

// NOTE: docs/architecture.md section 10.9 sets these limits. No specification governs them:
// our own design.
export const TEXT_LIMIT_BYTES = 64 * 1024;
export const ROW_LIMIT = 200;
export const LISTED_LIMIT = 50;
export const PREVIEW_LINES = 12;
export const PREVIEW_LIMIT = 2000;

const PREFIX = ';';
// NOTE: CR LF, LF, CR, VT, FF, NEL, LS and PS are the line breaks of Unicode (UAX #14,
// classes BK, CR, LF and NL).
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/u;

function isEntry(value: unknown): value is SnippetEntry {
    return (
        Array.isArray(value) &&
        value.length === 3 &&
        value.every((field) => typeof field === 'string')
    );
}

/** Narrows the unpacked `a(sss)` value of the setting. */
export function parseSnippetEntries(value: unknown): Snippet[] {
    if (!Array.isArray(value) || !value.every(isEntry))
        throw new Error('the snippets are not a list of three texts each');
    return value.map(([id, name, text]) => ({ id, name, text }));
}

export function toSnippetEntry(snippet: Snippet): SnippetEntry {
    return [snippet.id, snippet.name, snippet.text];
}

// The length of `text` in UTF-8. The preferences and the shell count alike without a codec.
function utf8Bytes(text: string): number {
    let bytes = 0;
    for (const char of text) {
        const point = char.codePointAt(0) ?? 0;
        if (point < 0x80) bytes += 1;
        else if (point < 0x800) bytes += 2;
        else bytes += point < 0x10000 ? 3 : 4;
    }
    return bytes;
}

function idProblem(id: string, others: readonly Snippet[]): SnippetProblems['id'] {
    if (id === '') return 'empty';
    return others.some((other) => other.id === id) ? 'taken' : null;
}

function nameProblem(name: string): SnippetProblems['name'] {
    if (name.trim() === '') return 'empty';
    return LINE_BREAK.test(name) ? 'lines' : null;
}

function textProblem(text: string): SnippetProblems['text'] {
    if (text === '') return 'empty';
    return utf8Bytes(text) > TEXT_LIMIT_BYTES ? 'too-long' : null;
}

/** The rules of docs/architecture.md section 10.9 for `snippet` beside `others`. */
export function checkSnippet(snippet: Snippet, others: readonly Snippet[]): SnippetProblems {
    return {
        id: idProblem(snippet.id, others),
        name: nameProblem(snippet.name),
        text: textProblem(snippet.text),
    };
}

function isValid(snippet: Snippet, others: readonly Snippet[]): boolean {
    return Object.values(checkSnippet(snippet, others)).every((problem) => problem === null);
}

/** Keeps the snippets that hold the rules, in their order. An id stays with its first one. */
export function readSnippets(entries: readonly Snippet[]): ReadSnippets {
    const snippets: Snippet[] = [];
    for (const entry of entries) {
        if (isValid(entry, snippets)) snippets.push(entry);
    }
    return { snippets, skipped: entries.length - snippets.length };
}

function sameSnippet(a: Snippet, b: Snippet): boolean {
    return a.id === b.id && a.name === b.name && a.text === b.text;
}

/** The list after a change, as `changeList` makes it. */
export function changeSnippets(
    snippets: readonly Snippet[],
    original: Snippet | null,
    next: Snippet | null,
): Snippet[] {
    return changeList(snippets, original, next, sameSnippet);
}

/**
 * The id a saved change of `original` keeps: its own, or `fresh` when it has none or an earlier
 * snippet of the list holds it, so that a broken snippet from another tool can be repaired.
 */
export function savedId(
    snippets: readonly Snippet[],
    original: Snippet | null,
    fresh: () => string,
): string {
    if (original === null || original.id === '') return fresh();
    const first = snippets.find((snippet) => snippet.id === original.id);
    return first === undefined || sameSnippet(first, original) ? original.id : fresh();
}

/** The text after `;` of a query that starts with it, trimmed, or null for any other. */
export function snippetQuery(query: string): string | null {
    const typed = query.trimStart();
    return typed.startsWith(PREFIX) ? typed.slice(PREFIX.length).trim() : null;
}

/** The snippets whose name matches `query`, best first, by the name tiers of section 6.1. */
export function rankSnippets(query: string, snippets: readonly Snippet[]): RankedSnippet[] {
    return rankNamed(query, snippets).map(({ item, tier }) => ({ snippet: item, tier }));
}

/** The snippets to list for `query`, at most `limit`, and how many more there are. */
export function listSnippets(
    query: string,
    snippets: readonly Snippet[],
    limit: number,
): { readonly listed: readonly Snippet[]; readonly more: number } {
    // No words name none, so they list them all.
    const found =
        query === '' ? snippets : rankSnippets(query, snippets).map(({ snippet }) => snippet);
    return { listed: found.slice(0, limit), more: Math.max(0, found.length - limit) };
}

// The first `limit` characters of `text` (code points, so no pair is split), and their count.
function take(text: string, limit: number): { readonly part: string; readonly count: number } {
    let count = 0;
    let end = 0;
    for (const char of text) {
        if (count === limit) break;
        count += 1;
        end += char.length;
    }
    return { part: text.slice(0, end), count };
}

/** The row's second line: the first line with content, at most `ROW_LIMIT` characters. */
export function firstLine(text: string): string {
    for (const line of text.split(LINE_BREAK)) {
        const shown = displayName(line).trim();
        if (shown !== '') return take(shown, ROW_LIMIT).part;
    }
    return '';
}

/** The pane's text: the first `PREVIEW_LINES` lines, at most `PREVIEW_LIMIT` characters. */
export function previewText(text: string): string {
    const shown: string[] = [];
    let left = PREVIEW_LIMIT;
    for (const line of text.split(LINE_BREAK, PREVIEW_LINES)) {
        // The break between two lines counts as one character.
        if (shown.length > 0) left -= 1;
        if (left < 0) break;
        const { part, count } = take(displayName(line), left);
        shown.push(part);
        left -= count;
    }
    return shown.join('\n');
}
