import { fold, type AppUse, parseQuery, Tier } from './match.js';

/** An action an app names in its desktop file (docs/architecture.md section 7.5). */
export interface DesktopAction {
    readonly id: string;
    readonly name: string;
}

/** An app and the actions of its desktop file, in the file's order. */
export interface AppWithActions {
    readonly id: string;
    readonly name: string;
    readonly actions: readonly DesktopAction[];
}

/** An action found by typing. */
export interface FoundAction<A extends AppWithActions> {
    readonly app: A;
    readonly action: DesktopAction;
    readonly tier: Tier;
}

/** The most actions of one app the action list holds. */
const LISTED = 8;
/** The most actions of one app a query finds. */
const FOUND = 2;
const TWO_LETTERS = /^.{2}/u;
// Kompas's own New Window runs this one (section 7.5).
const NEW_WINDOW = 'new-window';

/** The actions an app shows beside Kompas's own: all but New Window. */
function ownActions(actions: readonly DesktopAction[]): DesktopAction[] {
    return actions.filter(({ id }) => id !== NEW_WINDOW);
}

/** The actions of an app's action list, at most 8 (docs/architecture.md section 7.5). */
export function listedActions(actions: readonly DesktopAction[]): DesktopAction[] {
    return ownActions(actions).slice(0, LISTED);
}

// Every word is in one of the names, one at least in the app's, and one of two letters or more
// in the action's alone. All are folded.
function names(words: readonly string[], app: string, action: string): boolean {
    return (
        words.every((word) => app.includes(word) || action.includes(word)) &&
        words.some((word) => app.includes(word)) &&
        words.some((word) => TWO_LETTERS.test(word) && !app.includes(word) && action.includes(word))
    );
}

// NOTE: docs/architecture.md section 7.5: no specification governs this search, and GLib's
// own looks at no action names: our own design.
/**
 * The actions a query of two or more words finds, the apps in the order of use and then of
 * their names, at most 2 of each.
 */
export function rankActions<A extends AppWithActions>(
    query: string,
    apps: readonly A[],
    use: AppUse,
): FoundAction<A>[] {
    const { words } = parseQuery(query);
    if (words.length < 2) return [];
    const found = apps.flatMap((app) => {
        const folded = fold(app.name);
        const matches = ownActions(app.actions).filter((action) =>
            names(words, folded, fold(action.name)),
        );
        const used = use.get(app.id) ?? Infinity;
        return matches.length === 0 ? [] : [{ app, folded, used, matches }];
    });
    const order = <T>(a: T, b: T): number => (a === b ? 0 : a < b ? -1 : 1);
    found.sort(
        (a, b) => order(a.used, b.used) || order(a.folded, b.folded) || order(a.app.id, b.app.id),
    );
    return found.flatMap(({ app, matches }) =>
        matches.slice(0, FOUND).map((action) => ({ app, action, tier: Tier.AppAction })),
    );
}
