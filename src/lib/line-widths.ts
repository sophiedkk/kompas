/** The widths of a row's one line: the name first, the description in what is left. */
export interface LineWidths {
    readonly name: number;
    readonly description: number;
}

/**
 * Shares `width` so the description is cut off before the name is, and the name only once it
 * fills the line alone (docs/architecture.md section 5.10).
 */
export function lineWidths(
    width: number,
    spacing: number,
    natural: { readonly name: number; readonly description: number },
): LineWidths {
    const name = Math.min(natural.name, Math.max(0, width));
    const left = Math.max(0, width - name - spacing);
    return { name, description: Math.min(natural.description, left) };
}
