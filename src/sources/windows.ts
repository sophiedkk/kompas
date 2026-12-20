import type Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import { type ActionId, actionsFor } from '../lib/actions.js';
import { matchRanges, type TextRange } from '../lib/match.js';
import { matchWindows, type WindowCandidate } from '../lib/windows.js';
import type { ResultItem } from '../result.js';

/** A window result, with the desktop id of the app that owns the window. */
export interface WindowItem extends ResultItem {
    readonly appId: string | null;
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

function resultId(window: Meta.Window): string {
    // NOTE: a desktop id ends in ".desktop" and this id ends in digits, so the two never
    // collide. No specification governs this: our own design.
    return `window:${String(window.get_id())}`;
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
function runWindowAction(window: Meta.Window, action: ActionId): void {
    switch (action) {
        case 'switch':
            activateWindow(window);
            return;
        case 'close':
            window.delete(global.get_current_time());
            return;
        case 'open':
        case 'new-window':
        case 'quit':
        case 'show-in-files':
        case 'copy-path':
        case 'paste':
        case 'copy':
            return;
    }
}

function toItem(entry: Entry, highlights: readonly TextRange[]): WindowItem {
    const { candidate } = entry;
    return {
        id: candidate.id,
        kind: 'window',
        name: candidate.title,
        group: null,
        highlights,
        description: candidate.appName,
        appId: candidate.appId,
        gicon: entry.icon,
        actions: actionsFor({ kind: 'window', closable: entry.closable }),
        activate(action: ActionId): void {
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

/** Open windows from `Meta.Display`, listed anew on each search (docs/architecture.md section 6.2). */
export class WindowSource {
    search(query: string, limit: number): WindowItem[] {
        const entries = listEntries();
        const candidates = Array.from(entries.values(), (entry) => entry.candidate);
        return matchWindows(query, candidates, limit).flatMap((candidate) => {
            const entry = entries.get(candidate.id);
            return entry === undefined ? [] : [toItem(entry, matchRanges(candidate.title, query))];
        });
    }

    /** Every open window a search could list, by result id. */
    open(): Map<string, WindowItem> {
        return new Map(Array.from(listEntries(), ([id, entry]) => [id, toItem(entry, [])]));
    }
}
