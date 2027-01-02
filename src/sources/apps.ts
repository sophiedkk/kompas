import type Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import Shell from 'gi://Shell';

import {
    type AppAction,
    actionsFor,
    desktopActionId,
    isOwnAppAction,
    ownAppAction,
} from '../lib/actions.js';
import { type DesktopAction, listedActions, rankActions } from '../lib/app-actions.js';
import {
    type AppCandidate,
    matchRanges,
    parseQuery,
    rankApps,
    type TextRange,
    Tier,
} from '../lib/match.js';
import { warn } from '../lib/log.js';
import { rankNearApps } from '../lib/near.js';
import { programName } from '../lib/program.js';
import { appActionResultId, parseAppActionResultId } from '../lib/result-id.js';
import { SETTLED } from '../lib/search-status.js';
import type { Answer, PlacedResult, ResultItem, Source } from '../result.js';

interface Entry {
    readonly candidate: AppCandidate;
    readonly name: string;
    readonly id: string;
    /** Its desktop file's actions (section 7.5). */
    readonly actions: readonly DesktopAction[];
    readonly description: string | null;
    readonly icon: Gio.Icon | null;
}

// TODO(#26): @girs types lookup_app as non-null, but it returns NULL for an unknown id.
function lookupApp(system: Shell.AppSystem, id: string): Shell.App | null {
    return system.lookup_app(id);
}

// NOTE: app_is_stale in src/shell-app-system.c (tag 51.2) ignores the Actions key, so a
// Shell.App can keep older actions than get_installed() gives. It launches from its own, so
// Kompas reads the same ones, as the dash does (setApp in js/ui/appMenu.js). get_action_name
// (gio/gdesktopappinfo.c, GLib 2.90.2) gives the translated Name.
function actionsOf(system: Shell.AppSystem, id: string): DesktopAction[] {
    const info = lookupApp(system, id)?.get_app_info();
    const ids = info?.list_actions() ?? [];
    return ids.map((action) => ({ id: action, name: info?.get_action_name(action) ?? '' }));
}

function toEntry(system: Shell.AppSystem, info: Gio.AppInfo): Entry | null {
    const id = info.get_id();
    if (id === null || !info.should_show()) {
        return null;
    }
    const desktop = info instanceof GioUnix.DesktopAppInfo ? info : null;
    const candidate = {
        id,
        name: info.get_name(),
        keywords: desktop?.get_keywords() ?? [],
        genericName: desktop?.get_generic_name() ?? null,
        executable: programName(info.get_commandline()),
    };
    return {
        candidate,
        id,
        name: candidate.name,
        actions: actionsOf(system, id),
        // NOTE: for a desktop file get_description() is its Comment key (gdesktopappinfo.c, GLib 2.90.2).
        description: info.get_description(),
        icon: info.get_icon(),
    };
}

// NOTE: setApp in js/ui/appMenu.js (tag 51.2) runs a desktop action this way.
// g_desktop_app_info_launch_action (GLib 2.90.2) refuses an id the file no longer names.
function runOwnAction(app: Shell.App, id: string): void {
    if (!app.get_app_info().list_actions().includes(id)) {
        warn(`an app no longer names the action of its result`);
        return;
    }
    app.launch_action(id, global.get_current_time(), -1);
}

// NOTE: shell-app.c (tag 51.2): activate() launches a stopped app and raises the newest
// window of a running one. A new window follows AppIcon.activate in js/ui/appDisplay.js:
// only for a running app that can_open_new_window(), else activate(). Quit is the dash
// menu's request_quit() (js/ui/appMenu.js, tag 51.2).
function runAppAction(app: Shell.App, action: AppAction): void {
    if (isOwnAppAction(action)) {
        runOwnAction(app, desktopActionId(action));
        return;
    }
    switch (action) {
        case 'open':
            app.activate();
            return;
        case 'new-window':
            if (app.state === Shell.AppState.RUNNING && app.can_open_new_window()) {
                app.open_new_window(-1);
            } else {
                app.activate();
            }
            return;
        case 'quit':
            app.request_quit();
            return;
        case 'set-alias':
        case 'set-hotkey':
        case 'toggle-preview':
            // The engine runs the first two (section 10.10), the popup the third (section 5.9).
            return;
    }
}

interface Resolved {
    readonly running: boolean;
    readonly item: ResultItem<'app'>;
}

/** Installed apps from `Shell.AppSystem`, filtered by `should_show()` (docs/architecture.md section 6.1). */
export class AppSource implements Source {
    readonly name = 'apps';
    private readonly system = Shell.AppSystem.get_default();
    // A plain object is the signal tracker (docs/architecture.md section 4.3).
    private readonly tracker = {};
    private entries = new Map<string, Entry>();
    // The order of use as read on this opening (section 6.6).
    private use = new Map<string, number>();
    private answered: Answer = { results: [], progress: SETTLED };
    private query = '';
    // Resolved apps, so an app that did not change is the same object (section 6.4).
    private resolved = new Map<string, Resolved>();
    private resolvedActions = new Map<string, ResultItem<'app'>>();

    constructor() {
        this.refresh();
        this.system.connectObject(
            'installed-changed',
            () => {
                this.refresh();
            },
            this.tracker,
        );
    }

    // NOTE: docs/architecture.md section 6.6: read once per opening. shell_app_usage_get_most_used
    // (src/shell-app-usage.c, tag 51.2) gives the apps with a counted use, the most used first.
    open(): void {
        const used = Shell.AppUsage.get_default().get_most_used();
        this.use = new Map(used.map((app, place) => [app.get_id(), place]));
    }

    search(query: string): void {
        this.query = query;
        const candidates = this.candidates();
        const parsed = parseQuery(query);
        const apps = rankApps(query, candidates, Infinity, this.use).map(
            ({ app, tier }): PlacedResult => ({
                item: this.toItem(app, matchRanges(app.name, parsed)),
                at: { kind: 'row', tier },
            }),
        );
        const actions = rankActions(query, [...this.entries.values()], this.use).map(
            ({ app, action, tier }): PlacedResult => ({
                item: this.toActionItem(app, action, matchRanges(action.name, parsed)),
                at: { kind: 'row', tier },
            }),
        );
        this.answered = { results: [...apps, ...actions], progress: SETTLED };
    }

    answer(): Answer {
        return this.answered;
    }

    // NOTE: docs/architecture.md section 6.7: apps by their names only, not their actions.
    near(): PlacedResult[] {
        return rankNearApps(this.query, this.candidates(), this.use).map(({ app, tier }) => ({
            item: this.toItem(app, []),
            at: { kind: 'row', tier },
        }));
    }

    /**
     * The result for the app with desktop id `id`, or null when the app system does not know
     * the id or `should_show()` hides the app (docs/architecture.md section 5.7).
     */
    resolve(id: string): PlacedResult | null {
        const item = this.resolveItem(id);
        return item === null ? null : { item, at: { kind: 'row', tier: Tier.NamePrefix } };
    }

    private resolveItem(id: string): ResultItem | null {
        const named = parseAppActionResultId(id);
        if (named !== null) return this.resolveAction(named.appId, named.actionId);
        if (lookupApp(this.system, id) === null) return null;
        const entry = this.entries.get(id);
        if (entry === undefined) return null;
        const running = this.isRunning(id);
        const known = this.resolved.get(id);
        if (known?.running === running) return known.item;
        const item = this.toItem(entry.candidate, []);
        this.resolved.set(id, { running, item });
        return item;
    }

    private resolveAction(appId: string, actionId: string): ResultItem | null {
        const app = this.entries.get(appId);
        const action = app?.actions.find((each) => each.id === actionId);
        if (app === undefined || action === undefined) return null;
        const id = appActionResultId(appId, actionId);
        // An action's result does not change while the entries stand.
        const known = this.resolvedActions.get(id);
        if (known !== undefined) return known;
        const item = this.toActionItem(app, action, []);
        this.resolvedActions.set(id, item);
        return item;
    }

    // NOTE: docs/architecture.md section 7.5: the tile has the app's icon and the action's name.
    private toActionItem(
        app: Entry,
        action: DesktopAction,
        highlights: readonly TextRange[],
    ): ResultItem<'app'> {
        const system = this.system;
        const run = ownAppAction(action.id);
        return {
            id: appActionResultId(app.id, action.id),
            kind: 'app',
            name: action.name,
            highlights,
            description: app.name,
            badge: null,
            gicon: app.icon,
            actions: ['open'],
            activate(): void {
                const found = lookupApp(system, app.id);
                if (found !== null) runAppAction(found, run);
            },
        };
    }

    close(): void {
        this.answered = { results: [], progress: SETTLED };
        this.query = '';
        this.use = new Map();
    }

    destroy(): void {
        this.system.disconnectObject(this.tracker);
    }

    private candidates(): AppCandidate[] {
        return Array.from(this.entries.values(), (entry) => entry.candidate);
    }

    private refresh(): void {
        const entries = new Map<string, Entry>();
        for (const info of this.system.get_installed()) {
            const entry = toEntry(this.system, info);
            if (entry !== null) {
                entries.set(entry.candidate.id, entry);
            }
        }
        this.entries = entries;
        this.resolved = new Map();
        this.resolvedActions = new Map();
    }

    private isRunning(id: string): boolean {
        // NOTE: _updateQuitItem in js/ui/appMenu.js (tag 51.2) shows Quit only while the app
        // runs, and request_quit() refuses any other state (shell-app.c).
        return lookupApp(this.system, id)?.state === Shell.AppState.RUNNING;
    }

    private toItem(candidate: AppCandidate, highlights: readonly TextRange[]): ResultItem<'app'> {
        const system = this.system;
        const { id, name } = candidate;
        const entry = this.entries.get(id);
        const running = this.isRunning(id);
        const own = listedActions(entry?.actions ?? []);
        return {
            id,
            kind: 'app',
            name,
            highlights,
            description: entry?.description ?? null,
            badge: null,
            gicon: entry?.icon ?? null,
            actions: actionsFor({
                kind: 'app',
                running,
                described: (entry?.description ?? null) !== null,
                ownActions: own.map((action) => action.id),
            }),
            actionNames: new Map(own.map((action) => [ownAppAction(action.id), action.name])),
            activate(action: AppAction): void {
                const app = lookupApp(system, id);
                if (app !== null) runAppAction(app, action);
            },
        };
    }
}
