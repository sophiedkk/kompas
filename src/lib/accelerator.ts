// Modifier aliases merge to one name (docs/architecture.md section 9.2).
const MODIFIERS: ReadonlyMap<string, string> = new Map([
    ['control', 'control'],
    ['ctrl', 'control'],
    ['primary', 'control'],
    ['shift', 'shift'],
    ['alt', 'alt'],
    ['mod1', 'alt'],
    ['super', 'super'],
    ['mod4', 'super'],
    ['hyper', 'hyper'],
    ['meta', 'meta'],
]);

/**
 * Returns one spelling for an accelerator such as `<Super>slash`, so two spellings of the
 * same keystroke compare equal, or null when `text` is not an accelerator.
 */
export function normalizeAccelerator(text: string): string | null {
    const modifiers = new Set<string>();
    let rest = text.trim();
    while (rest.startsWith('<')) {
        const end = rest.indexOf('>');
        if (end === -1) return null;
        const modifier = MODIFIERS.get(rest.slice(1, end).toLowerCase());
        if (modifier === undefined) return null;
        modifiers.add(modifier);
        rest = rest.slice(end + 1);
    }
    if (rest === '' || /[<>\s]/.test(rest)) return null;
    const key = rest.length === 1 ? rest.toLowerCase() : rest;
    // The key holds no `<` or `>`, so a plain string can never spell a keystroke with modifiers.
    return (
        [...modifiers]
            .sort()
            .map((modifier) => `<${modifier}>`)
            .join('') + key
    );
}

/** A set of accelerators that some schema key or custom shortcut holds. */
export interface Binding {
    /** Names the holder for the log, such as `org.gnome.shell.keybindings toggle-overview`. */
    readonly source: string;
    readonly accelerators: readonly string[];
    /**
     * Names the holder for the preferences window, such as a schema key's summary. The shell
     * leaves it out, because a label can carry the user's own text.
     */
    readonly label?: string;
}

export interface Clash {
    /** The accelerator as Kompas's own setting spells it. */
    readonly accelerator: string;
    readonly source: string;
}

/** Returns each binding that holds one of `own`, once per accelerator and source. */
export function findClashes(own: readonly string[], bindings: readonly Binding[]): Clash[] {
    const clashes: Clash[] = [];
    for (const accelerator of own) {
        const normal = normalizeAccelerator(accelerator);
        if (normal === null) continue;
        for (const binding of bindings) {
            if (binding.accelerators.some((other) => normalizeAccelerator(other) === normal)) {
                clashes.push({ accelerator, source: binding.source });
            }
        }
    }
    return clashes;
}

/**
 * Returns the label of each binding that holds one of `own`, once each, in binding order. A
 * binding without a label shows its source.
 */
export function clashLabels(own: readonly string[], bindings: readonly Binding[]): string[] {
    const clashing = new Set(findClashes(own, bindings).map((clash) => clash.source));
    const labels: string[] = [];
    for (const binding of bindings) {
        if (!clashing.has(binding.source)) continue;
        const label = binding.label ?? binding.source;
        if (!labels.includes(label)) labels.push(label);
    }
    return labels;
}
