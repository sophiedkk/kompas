// The plain part of the file index search (docs/architecture.md section 6.5).

const WORD_LIMIT = 8;
// NOTE: tracker:unaccent drops combining marks (tracker-parser-libicu.c, tinysparql 3.12.0), so a
// word of marks only would be empty there and match every name.
const MARKS = /\p{M}/gu;
/**
 * The words the index is asked for: the first 8 typed, in NFKD, so `tracker:unaccent` can't turn
 * a full-width character into a GLOB wildcard after `parameters` escaped the word.
 */
export function searchWords(terms: readonly string[]): string[] {
    return terms
        .slice(0, WORD_LIMIT)
        .map((term) => term.normalize('NFKD'))
        .filter((word) => word.replace(MARKS, '') !== '');
}

// NOTE: LITERAL_CONTAINS in core/tracker-sparql.c (tinysparql 3.12.0) compiles CONTAINS to
// SQLite's GLOB, where a bracket expression matches `*`, `?` or `[` as written.
function globEscape(word: string): string {
    return word.replace(/[*?[]/g, '[$&]');
}

/**
 * The values bound to `statementText(words.length)`. STRSTARTS is a range comparison, so the
 * order binds the first word again, without brackets.
 */
export function parameters(words: readonly string[]): [string, string][] {
    const bound = words.map((word, index): [string, string] => [
        `w${String(index)}`,
        globEscape(word),
    ]);
    return [...bound, ['first', words[0] ?? '']];
}

function folded(value: string): string {
    return `tracker:unaccent(tracker:case-fold(${value}))`;
}

/**
 * The query for `count` words. The words are parameters, never part of the text. GRAPH instead
 * of FROM halves the time on an index of 43,000 entries.
 */
export function statementText(count: number, limit: number): string {
    const filters = Array.from(
        { length: count },
        (_, index) => `FILTER(CONTAINS(${folded('?name')}, ${folded(`~w${String(index)}`)}))`,
    );
    return [
        'SELECT ?url ?name ?modified',
        '(EXISTS { ?file nie:interpretedAs ?content . ?content a nfo:Folder } AS ?folder)',
        'WHERE { GRAPH tracker:FileSystem {',
        '?file a nfo:FileDataObject ; nie:url ?url ; nfo:fileName ?name ;',
        'nfo:fileLastModified ?modified ; nie:dataSource ?source .',
        '?source tracker:available true .',
        ...filters,
        `} } ORDER BY DESC(STRSTARTS(${folded('?name')}, ${folded('~first')})) DESC(?modified)`,
        `LIMIT ${String(limit)}`,
    ].join('\n');
}

/** The last segment of a parse name, for a file whose name GJS can't read. */
export function lastSegment(parseName: string): string {
    return parseName.slice(parseName.lastIndexOf('/') + 1);
}

/** Line 2 of a file row; `folder` comes from `shownFolder`. */
export function detailLine(folder: string, date: string | null): string {
    return date === null ? folder : `${folder} · ${date}`;
}
