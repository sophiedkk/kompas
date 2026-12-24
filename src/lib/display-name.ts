// NOTE: docs/architecture.md section 6.5: a name or folder shows a space for each line break
// and control character (Unicode Cc, Zl, Zp) and loses the characters that change direction.
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const DIRECTION = /\p{Bidi_Control}/gu;

/** `text` as Kompas shows a file name or folder, so no character can disguise it. */
export function displayName(text: string): string {
    return text.replace(DIRECTION, '').replace(BREAKS, ' ');
}

/** `folder` with the home folder written as `~`. */
export function tildeFolder(folder: string, home: string): string {
    if (folder === home) return '~';
    return folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder;
}

/** `folder` as Kompas shows it: cleaned, with `~`, and isolated (section 6.5). */
export function shownFolder(folder: string, home: string): string {
    // NOTE: U+2068 and U+2069 isolate the path's direction from the text around it (UAX #9).
    return `\u2068${displayName(tildeFolder(folder, home))}\u2069`;
}
