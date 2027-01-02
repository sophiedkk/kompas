// The name of an accelerator as people read it, such as Super+/ (docs/architecture.md section 4.8).
import { normalizeAccelerator } from './accelerator.js';

/** What the name needs to know of the keyboard: a key's value by name, and its character. */
export interface Keys {
    keyval(name: string): number | null;
    /** The code point the key gives, or 0 when it gives none. */
    unicode(keyval: number): number;
}

// NOTE: gtk_accelerator_print_label in gtk/gtkaccelgroup.c (GTK tag 4.24.2), which GNOME's apps
// and Settings show: this order, "+" between the parts and these msgids.
const MODIFIERS = [
    ['shift', 'Shift'],
    ['control', 'Ctrl'],
    ['alt', 'Alt'],
    ['super', 'Super'],
    ['hyper', 'Hyper'],
    ['meta', 'Meta'],
] as const;

// A key that gives a character of its own: not a space, a control code or an unassigned one.
const GRAPHIC = /^[^\p{C}\p{Z}]$/u;

function codePoint(name: string, keys: Keys): number {
    const direct = /^U([0-9a-f]{4,6})$/i.exec(name)?.[1];
    if (direct !== undefined) return Math.min(parseInt(direct, 16), 0x10ffff);
    const keyval = keys.keyval(name) ?? keys.keyval(name.toLowerCase());
    return keyval === null ? 0 : keys.unicode(keyval);
}

function keyLabel(name: string, keys: Keys, translate: (msgid: string) => string): string {
    const code = codePoint(name, keys);
    if (code === 0x20) return translate('Space');
    const character = String.fromCodePoint(code);
    if (character === '\\') return translate('Backslash');
    if (GRAPHIC.test(character)) {
        const upper = character.toUpperCase();
        const shown = upper.length === character.length ? upper : character;
        return name.startsWith('KP_') ? `${translate('KP')} ${shown}` : shown;
    }
    const plain = name.replace(/^XF86/, '');
    const translated = translate(plain);
    return translated === plain ? plain.replaceAll('_', ' ') : translated;
}

/**
 * Names an accelerator such as `<Super>slash`, with the names `translate` gives for GTK's
 * msgids, or returns null when `text` names no keystroke.
 */
export function acceleratorLabel(
    text: string,
    keys: Keys,
    translate: (msgid: string) => string,
): string | null {
    const normal = normalizeAccelerator(text);
    // Mutter reads "disabled" as no keystroke (meta_parse_accelerator, src/core/prefs.c, 51.2).
    if (normal === null || normal === 'disabled') return null;
    const key = normal.slice(normal.lastIndexOf('>') + 1);
    const held = MODIFIERS.filter(([modifier]) => normal.includes(`<${modifier}>`));
    return [...held.map(([, msgid]) => translate(msgid)), keyLabel(key, keys, translate)].join('+');
}
