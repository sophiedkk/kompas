import type Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import Shell from 'gi://Shell';

import { type AppCandidate, matchApps } from '../lib/match.js';
import { programName } from '../lib/program.js';
import type { ActivationMode, ResultItem } from '../popup.js';

interface Entry {
    readonly candidate: AppCandidate;
    readonly description: string | null;
    readonly icon: Gio.Icon | null;
}

function toEntry(info: Gio.AppInfo): Entry | null {
    const id = info.get_id();
    if (id === null || !info.should_show()) {
        return null;
    }
    const keywords = info instanceof GioUnix.DesktopAppInfo ? (info.get_keywords() ?? []) : [];
    const candidate = {
        id,
        name: info.get_name(),
        keywords,
        executable: programName(info.get_commandline()),
    };
    // NOTE: for a desktop file get_description() is its Comment key (gdesktopappinfo.c, GLib 2.90.2).
    return { candidate, description: info.get_description(), icon: info.get_icon() };
}

// TODO(#26): @girs types lookup_app as non-null, but it returns NULL for an unknown id.
function lookupApp(system: Shell.AppSystem, id: string): Shell.App | null {
    return system.lookup_app(id);
}

// NOTE: shell-app.c (tag 51.2): activate() launches a stopped app and raises the newest
// window of a running one. A new window follows AppIcon.activate in js/ui/appDisplay.js:
// only for a running app that can_open_new_window(), else activate().
function activateApp(app: Shell.App, mode: ActivationMode): void {
    switch (mode) {
        case 'default':
            app.activate();
            return;
        case 'new-window':
            if (app.state === Shell.AppState.RUNNING && app.can_open_new_window()) {
                app.open_new_window(-1);
            } else {
                app.activate();
            }
            return;
    }
}

/** Installed apps from `Shell.AppSystem`, filtered by `should_show()` (docs/architecture.md section 6.1). */
export class AppSource {
    private readonly system = Shell.AppSystem.get_default();
    // A plain object is the signal tracker (docs/architecture.md section 4.3).
    private readonly tracker = {};
    private entries = new Map<string, Entry>();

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

    search(query: string, limit: number): ResultItem[] {
        const candidates = Array.from(this.entries.values(), (entry) => entry.candidate);
        return matchApps(query, candidates, limit).map((candidate) => this.toItem(candidate));
    }

    /**
     * The result for the app with desktop id `id`, or null when the app system does not know
     * the id or `should_show()` hides the app (docs/architecture.md section 5.7).
     */
    itemFor(id: string): ResultItem | null {
        if (lookupApp(this.system, id) === null) return null;
        const entry = this.entries.get(id);
        return entry === undefined ? null : this.toItem(entry.candidate);
    }

    destroy(): void {
        this.system.disconnectObject(this.tracker);
    }

    private refresh(): void {
        const entries = new Map<string, Entry>();
        for (const info of this.system.get_installed()) {
            const entry = toEntry(info);
            if (entry !== null) {
                entries.set(entry.candidate.id, entry);
            }
        }
        this.entries = entries;
    }

    private toItem(candidate: AppCandidate): ResultItem {
        const system = this.system;
        const { id, name } = candidate;
        const entry = this.entries.get(id);
        return {
            id,
            kind: 'app',
            name,
            description: entry?.description ?? null,
            gicon: entry?.icon ?? null,
            activate(mode: ActivationMode): void {
                const app = lookupApp(system, id);
                if (app !== null) activateApp(app, mode);
            },
        };
    }
}
