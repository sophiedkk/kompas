import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { actionsFor, type WindowAction } from '../lib/actions.js';
import { matchRanges, parseQuery, type TextRange } from '../lib/match.js';
import { CARD_ROWS } from '../lib/merge.js';
import { isWindowResultId, windowResultId } from '../lib/result-id.js';
import { SETTLED } from '../lib/search-status.js';
import { matchWindows, type WindowCandidate } from '../lib/windows.js';
import type { Answer, PlacedResult, ResultCard, ResultItem, Source } from '../result.js';

// NOTE: docs/architecture.md section 5.10: the card of the open windows. Its icon is
// adwaita-icon-theme's, which the shell falls back to.
function windowsCard(): ResultCard {
    const gicon = Gio.ThemedIcon.new('focus-windows-symbolic');
    return { id: 'windows', heading: { name: _('Windows'), gicon } };
}

interface Entry {
    readonly candidate: WindowCandidate;
    readonly icon: Gio.Icon | null;
    readonly closable: boolean;
}

// TODO(#26): @girs types these four as non-null, but Mutter returns NULL for a window
// without a title or workspace (window.c, Mutter 51.2), and the shell for an untracked
// window and an app without an icon (shell-window-tracker.c and shell-app.c, tag 51.2).
function titleOf(window: Meta.Window): string | null {
    return window.get_title();
}

function workspaceOf(window: Meta.Window): Meta.Workspace | null {
    return window.get_workspace();
}

function appOf(window: Meta.Window): Shell.App | null {
    return Shell.WindowTracker.get_default().get_window_app(window);
}

function iconOf(app: Shell.App): Gio.Icon | null {
    return app.get_icon();
}

// NOTE: getWindows in js/ui/altTab.js (tag 51.2): an attached dialog stands for its parent,
// and skip_taskbar windows and duplicates are dropped. NORMAL_ALL lists every workspace in
// most-recently-used order, minimized windows last (meta_display_get_tab_list, Mutter 51.2).
function listWindows(): Meta.Window[] {
    return global.display
        .get_tab_list(Meta.TabList.NORMAL_ALL, null)
        .map((window) =>
            window.is_attached_dialog() ? (window.get_transient_for() ?? window) : window,
        )
        .filter((window, index, all) => !window.skip_taskbar && all.indexOf(window) === index);
}

/**
 * The titles of the windows a search lists for the app `appId`, on every workspace, the most
 * recently used first (docs/architecture.md section 5.13).
 */
export function appWindowTitles(appId: string): string[] {
    return listWindows()
        .filter((window) => ownerOf(appOf(window)).appId === appId)
        .map((window) => titleOf(window) ?? '')
        .filter((title) => title !== '');
}

function resultId(window: Meta.Window): string {
    return windowResultId(window.get_id());
}

// NOTE: shell-app.c (tag 51.2): a window-backed app has no app info and takes its name from
// the WM_CLASS, and its id is one no app result carries, so it counts as no app.
function ownerOf(
    app: Shell.App | null,
): Pick<WindowCandidate, 'appId' | 'appName' | 'appKeywords' | 'appGenericName'> {
    if (app === null || app.is_window_backed()) {
        return { appId: null, appName: null, appKeywords: [], appGenericName: null };
    }
    const info = app.get_app_info();
    return {
        appId: app.get_id(),
        appName: info.get_name(),
        appKeywords: info.get_keywords() ?? [],
        appGenericName: info.get_generic_name() ?? null,
    };
}

function toEntry(window: Meta.Window, mru: number): Entry | null {
    const title = titleOf(window);
    if (title === null || title === '') {
        return null;
    }
    const app = appOf(window);
    const candidate = { id: resultId(window), title, mru, ...ownerOf(app) };
    return { candidate, icon: app === null ? null : iconOf(app), closable: window.can_close() };
}

function activateWindow(window: Meta.Window): void {
    // NOTE: activateWindow in js/ui/main.js (tag 51.2) makes these calls and also hides
    // the overview, so Kompas makes them itself (docs/architecture.md section 6.2).
    const time = global.get_current_time();
    const workspace = workspaceOf(window);
    const active = global.workspace_manager.get_active_workspace();
    if (workspace !== null && workspace.index() !== active.index()) {
        workspace.activate_with_focus(window, time);
    } else {
        window.activate(time);
    }
}

// NOTE: the window menu and the overview's close button call delete() with the current time
// (js/ui/windowMenu.js and js/ui/windowPreview.js, tag 51.2); the menu offers it only when
// can_close() is true.
function runWindowAction(window: Meta.Window, action: WindowAction): void {
    switch (action) {
        case 'switch':
            activateWindow(window);
            return;
        case 'close':
            window.delete(global.get_current_time());
            return;
    }
}

function toItem(entry: Entry, highlights: readonly TextRange[]): ResultItem<'window'> {
    const { candidate } = entry;
    return {
        id: candidate.id,
        kind: 'window',
        name: candidate.title,
        highlights,
        description: candidate.appName,
        badge: null,
        gicon: entry.icon,
        actions: actionsFor({ kind: 'window', closable: entry.closable }),
        activate(action: WindowAction): void {
            // The window may have closed since the search, so it is looked up again.
            const window = listWindows().find((open) => resultId(open) === candidate.id);
            if (window !== undefined) runWindowAction(window, action);
        },
    };
}

function listEntries(): Map<string, Entry> {
    const entries = new Map<string, Entry>();
    listWindows().forEach((window, mru) => {
        const entry = toEntry(window, mru);
        if (entry !== null) {
            entries.set(entry.candidate.id, entry);
        }
    });
    return entries;
}

// What a window result shows, so a window that did not change keeps its object (section 6.4).
function signature(entry: Entry): string {
    const { id, title, appId, appName } = entry.candidate;
    return JSON.stringify([id, title, appId, appName, entry.closable]);
}

/** Open windows from `Meta.Display`, listed anew on each search (docs/architecture.md section 6.2). */
export class WindowSource implements Source {
    readonly name = 'windows';
    #answered: Answer = { results: [], progress: SETTLED };
    #resolved = new Map<
        string,
        { readonly signature: string; readonly item: ResultItem<'window'> }
    >();

    open(): void {
        // A window list is read on each search and follows no live state.
    }

    search(query: string): void {
        const entries = listEntries();
        const candidates = Array.from(entries.values(), (entry) => entry.candidate);
        const at = { kind: 'card' as const, card: windowsCard() };
        const parsed = parseQuery(query);
        const results = matchWindows(query, candidates, CARD_ROWS).flatMap((candidate) => {
            const entry = entries.get(candidate.id);
            if (entry === undefined) return [];
            return [{ item: toItem(entry, matchRanges(candidate.title, parsed)), at }];
        });
        this.#answered = { results, progress: SETTLED };
    }

    answer(): Answer {
        return this.#answered;
    }

    /** The window with result id `id` if it is open and a search could list it. */
    resolve(id: string): PlacedResult | null {
        const item = this.#resolveItem(id);
        return item === null ? null : { item, at: { kind: 'card', card: windowsCard() } };
    }

    #resolveItem(id: string): ResultItem | null {
        if (!isWindowResultId(id)) return null;
        const entry = listEntries().get(id);
        if (entry === undefined) return null;
        const known = this.#resolved.get(id);
        if (known?.signature === signature(entry)) return known.item;
        const item = toItem(entry, []);
        this.#resolved.set(id, { signature: signature(entry), item });
        return item;
    }

    close(): void {
        this.#answered = { results: [], progress: SETTLED };
        this.#resolved.clear();
    }
}
