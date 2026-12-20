/** An action a result offers (docs/architecture.md section 7.1). */
export type ActionId =
    | 'open'
    | 'new-window'
    | 'quit'
    | 'switch'
    | 'close'
    | 'show-in-files'
    | 'copy-path'
    | 'paste'
    | 'copy';

/** What decides the actions of a result; the adapters read each fact from the shell. */
export type ResultFacts =
    | { readonly kind: 'app'; readonly running: boolean }
    | { readonly kind: 'window'; readonly closable: boolean }
    | {
          readonly kind: 'provider';
          readonly desktopId: string;
          /** The scheme `GLib.Uri.peek_scheme` finds in the provider's own result id. */
          readonly scheme: string | null;
          /** True when `Gio.File.new_for_uri(id).get_path()` gives a path. */
          readonly hasPath: boolean;
          readonly hasClipboardText: boolean;
      };

// NOTE: docs/architecture.md section 7.1: Nautilus 51.2 uses the hit's URI as the result id
// (src/nautilus-shell-search-provider.c), and Files results are this provider's.
const FILES_DESKTOP_ID = 'org.gnome.Nautilus.desktop';

/**
 * The actions of a result, the default first. An app offers Quit only while it runs, as the
 * dash's menu shows it, and a window offers Close only when it can be closed.
 */
export function actionsFor(facts: ResultFacts): readonly ActionId[] {
    switch (facts.kind) {
        case 'app':
            return facts.running ? ['open', 'new-window', 'quit'] : ['open', 'new-window'];
        case 'window':
            return facts.closable ? ['switch', 'close'] : ['switch'];
        case 'provider':
            if (facts.desktopId === FILES_DESKTOP_ID && facts.scheme !== null)
                return facts.hasPath
                    ? ['open', 'show-in-files', 'copy-path']
                    : ['open', 'show-in-files'];
            return facts.hasClipboardText ? ['paste', 'copy'] : ['open'];
    }
}

/**
 * The action Enter or a click runs. With Ctrl held it is New Window where the result offers
 * one, and the default otherwise (docs/architecture.md section 7.1).
 */
export function chosenAction(actions: readonly ActionId[], ctrl: boolean): ActionId | null {
    if (ctrl && actions.includes('new-window')) return 'new-window';
    return actions[0] ?? null;
}

/**
 * True when running `action` counts as a pick for the history (docs/architecture.md section
 * 8.2). Quit and Close end the thing you picked, so they do not raise it.
 */
export function recordsPick(action: ActionId): boolean {
    switch (action) {
        case 'quit':
        case 'close':
            return false;
        case 'open':
        case 'new-window':
        case 'switch':
        case 'show-in-files':
        case 'copy-path':
        case 'paste':
        case 'copy':
            return true;
    }
}
