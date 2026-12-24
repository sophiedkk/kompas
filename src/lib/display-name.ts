// NOTE: docs/architecture.md section 6.5: a name or folder shows a space for each line break
// and control character (Unicode Cc, Zl, Zp) and loses the characters that change direction.
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const DIRECTION = /\p{Bidi_Control}/gu;

/** `text` as Kompas shows a file name or folder, so no character can disguise it. */
export function displayName(text: string): string {
    return text.replace(DIRECTION, '').replace(BREAKS, ' ');
}
