import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { errorCode } from '../error-code.js';
import { actionsFor, type ScriptAction } from '../lib/actions.js';
import { warn } from '../lib/log.js';
import { matchRanges, parseQuery, type TextRange } from '../lib/match.js';
import { CARD_ROWS } from '../lib/merge.js';
import { isScriptResultId, scriptFileName, scriptResultId } from '../lib/result-id.js';
import {
    cleanText,
    type ListedScript,
    listScripts,
    parseApprovals,
    rankScripts,
} from '../lib/scripts.js';
import { SETTLED } from '../lib/search-status.js';
import { SCRIPTS_KEY } from '../lib/settings.js';
import type { Answer, PlacedResult, ResultCard, ResultItem, Source } from '../result.js';
import { type ReadScripts, readScripts, scriptsFolder } from '../script-files.js';
import { SCRIPT_ICON } from '../script-messages.js';
import type { AskingScript } from './script-text.js';

const NOTHING: Answer = { results: [], progress: SETTLED };

/** What a script's actions call. */
export interface ScriptHost {
    /** Runs the approved script of a file name (section 10.15). */
    run(fileName: string): void;
    /** Opens the view that asks for a script's text (section 10.13). */
    askText(script: AskingScript): void;
    /** Asks the preferences for the approval dialog of a script (section 10.14). */
    askApproval(item: { readonly id: string; readonly name: string }): void;
}

function createItem(
    script: ListedScript,
    highlights: readonly TextRange[],
    host: ScriptHost,
): ResultItem<'script'> {
    const { fileName, approved, name, description, hint } = script;
    const id = scriptResultId(fileName);
    return {
        id,
        kind: 'script',
        name,
        highlights,
        description: approved ? description : _('Needs approval'),
        badge: null,
        // NOTE: docs/architecture.md section 10.13: every script row has this icon, which no
        // setting changes.
        gicon: Gio.ThemedIcon.new(SCRIPT_ICON),
        actions: actionsFor({ kind: 'script', approved, asks: hint !== null }),
        activate(action: ScriptAction): void {
            switch (action) {
                case 'run-script':
                    host.run(fileName);
                    return;
                case 'ask-script-text':
                    host.askText({ fileName, title: name, hint: hint ?? '' });
                    return;
                case 'approve-script':
                    host.askApproval({ id, name });
                    return;
                case 'set-alias':
                case 'set-hotkey':
                    // The engine runs these (section 10.10).
                    return;
            }
        },
    };
}

// NOTE: docs/architecture.md section 5.10: the card of the scripts.
function scriptsCard(): ResultCard {
    return {
        id: 'scripts',
        heading: { name: _('Scripts'), gicon: Gio.ThemedIcon.new(SCRIPT_ICON) },
    };
}

function sameFiles(a: ReadScripts, b: ReadScripts): boolean {
    return a.size === b.size && [...a].every(([name, read]) => b.get(name) === read);
}

/**
 * Script rows (docs/architecture.md section 10.13): at most five scripts of
 * `~/.config/kompas/scripts` that match, in one card. The folder is read while the popup is
 * open, and what was read is kept until `destroy()`.
 */
export class ScriptSource implements Source {
    readonly name = 'scripts';
    readonly #settings: Gio.Settings;
    readonly #host: ScriptHost;
    readonly #folder = scriptsFolder();
    #files: ReadScripts = new Map();
    // The approvals as read on this opening, or null while the popup is closed.
    #approvals: ReadonlyMap<string, string> | null = null;
    #scripts: readonly ListedScript[] = [];
    #query = '';
    #answered: Answer = NOTHING;
    #cancellable: Gio.Cancellable | null = null;
    #reading: Promise<void> = Promise.resolve();
    // A result is the same object while what it shows stays the same (section 6.4).
    readonly #items = new Map<string, { readonly key: string; readonly item: ResultItem }>();

    constructor(settings: Gio.Settings, host: ScriptHost) {
        this.#settings = settings;
        this.#host = host;
    }

    /** Test hook: settles when the last read of the folder has ended. */
    get reading(): Promise<void> {
        return this.#reading;
    }

    open(changed: () => void): void {
        this.#approvals = this.#readApprovals();
        this.#scripts = this.#list(this.#approvals);
        const cancellable = new Gio.Cancellable();
        this.#cancellable = cancellable;
        this.#reading = this.#read(cancellable, changed).catch((thrown: unknown) => {
            // A count or a code only: a name or a text is the user's own.
            if (!cancellable.is_cancelled())
                warn(`scripts: reading the folder failed: ${errorCode(thrown)}`);
        });
    }

    search(query: string): void {
        this.#query = query;
        const at = { kind: 'card' as const, card: scriptsCard() };
        const parsed = parseQuery(query);
        const results = rankScripts(query, this.#scripts)
            .slice(0, CARD_ROWS)
            .map(({ script }) => ({
                item: this.#item(script, matchRanges(script.name, parsed)),
                at,
            }));
        this.#answered = { results, progress: SETTLED };
    }

    answer(): Answer {
        return this.#answered;
    }

    // NOTE: docs/architecture.md section 10.13: every name in the setting resolves, also before
    // the folder was read; a run reads and checks the file itself.
    resolve(id: string): PlacedResult | null {
        if (!isScriptResultId(id)) return null;
        const fileName = scriptFileName(id);
        const approvals = this.#approvals ?? this.#readApprovals();
        if (!approvals.has(fileName)) return null;
        // NOTE: docs/architecture.md section 10.13: while the popup is closed, what was read
        // can be older than the approval, and the run decides on the file as it is now.
        const closed = this.#approvals === null;
        const listed = closed ? this.#list(approvals) : this.#scripts;
        const found = listed.find(
            (candidate) => candidate.fileName === fileName && (!closed || candidate.approved),
        ) ?? {
            fileName,
            approved: true,
            name: cleanText(fileName),
            description: null,
            keywords: [],
            hint: null,
        };
        // NOTE: docs/architecture.md section 10.13: a hotkey resolves while the popup is
        // closed, so its run reads the file and asks for the text the file asks for now.
        const script = closed ? { ...found, hint: null } : found;
        const at = { kind: 'card' as const, card: scriptsCard() };
        return { item: this.#item(script, []), at };
    }

    close(): void {
        this.#cancellable?.cancel();
        this.#cancellable = null;
        this.#approvals = null;
        this.#scripts = [];
        this.#query = '';
        this.#answered = NOTHING;
        this.#items.clear();
    }

    destroy(): void {
        this.close();
        this.#files = new Map();
    }

    async #read(cancellable: Gio.Cancellable, changed: () => void): Promise<void> {
        const known = this.#files;
        const before = new Map(known);
        const { files, failed } = await readScripts(this.#folder, known, cancellable);
        const approvals = this.#approvals;
        if (cancellable.is_cancelled() || approvals === null) return;
        if (failed > 0) warn(`scripts: ${String(failed)} files could not be read`);
        this.#files = files;
        if (sameFiles(before, files)) return;
        this.#scripts = this.#list(approvals);
        this.search(this.#query);
        changed();
    }

    #readApprovals(): Map<string, string> {
        const value: unknown = this.#settings.get_value(SCRIPTS_KEY).deepUnpack();
        return parseApprovals(value);
    }

    #list(approvals: ReadonlyMap<string, string>): ListedScript[] {
        const files = [...this.#files.values()].flatMap(({ script }) =>
            script === null ? [] : [script],
        );
        return listScripts(files, approvals);
    }

    #item(script: ListedScript, highlights: readonly TextRange[]): ResultItem {
        const { fileName, approved, name, description, hint } = script;
        const key = JSON.stringify([approved, name, description, hint, highlights]);
        const known = this.#items.get(fileName);
        if (known?.key === key) return known.item;
        const item = createItem(script, highlights, this.#host);
        this.#items.set(fileName, { key, item });
        return item;
    }
}
