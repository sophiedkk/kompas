import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import type { CommandModule } from '../commands/command.js';
import {
    actionsFor,
    type CommandAction,
    type CommandState,
    type OwnAction,
} from '../lib/actions.js';
import type { ModuleCalls } from '../lib/command-modules.js';
import { badgeOf, rankCommands, rankNearCommands, secondLineOf } from '../lib/commands.js';
import { openModules, readState, releaseModules } from '../lib/command-modules.js';
import { error } from '../lib/log.js';
import { matchRanges, parseQuery, type TextRange, Tier } from '../lib/match.js';
import { commandResultId } from '../lib/result-id.js';
import { SETTLED } from '../lib/search-status.js';
import type { Answer, PlacedResult, ResultItem, RowBadge, Source } from '../result.js';

// The line of an action whose words the module gives.
function moduleLine(module: CommandModule, action: 'show-block' | OwnAction): string | null {
    return (action === 'show-block' ? module.block?.label : module.note?.()) ?? null;
}

function secondLineText(module: CommandModule, action: CommandAction | null): string | null {
    switch (action) {
        case 'open':
            return _('Open');
        case 'turn-on':
            return _('Turn on');
        case 'turn-off':
            return _('Turn off');
        case 'show-block':
        case 'run-power':
        case 'clear-clips':
        case 'show-history':
            return moduleLine(module, action);
        case 'set-alias':
        case 'set-hotkey':
        case 'toggle-preview':
        case null:
            return null;
    }
}

function badgeOfState(state: CommandState): RowBadge | null {
    switch (badgeOf(state)) {
        case 'on':
            return { text: _('On'), active: true };
        case 'off':
            return { text: _('Off'), active: false };
        case 'blocked':
            return { text: _('Blocked'), active: false };
        case null:
            return null;
    }
}

/**
 * Command rows (docs/architecture.md section 10.1): it lists the commands of its modules that
 * match, by the tiers of apps, and follows their state while the popup is open.
 */
export class CommandSource implements Source {
    readonly name = 'commands';
    readonly #modules: readonly CommandModule[];
    readonly #ran: (module: CommandModule, action: CommandAction) => void;
    #changed: (() => void) | null = null;
    #query: string | null = null;
    #answered: Answer = { results: [], progress: SETTLED };
    // The state each module had when it was read last, so a signal without a new state is dropped.
    readonly #states = new Map<string, CommandState | null>();
    // A result is the same object while its state and highlights stay the same (section 6.4).
    // Each set of highlights has its own, so resolve() and a search do not replace each other's.
    readonly #items = new Map<
        string,
        { readonly key: string; readonly item: ResultItem<'command'> }
    >();

    /** `ran` hears of each action after its module ran it. */
    constructor(
        modules: readonly CommandModule[],
        ran: (module: CommandModule, action: CommandAction) => void,
    ) {
        this.#modules = modules;
        this.#ran = ran;
    }

    open(changed: () => void): void {
        this.#changed = changed;
        for (const module of this.#modules) this.#read(module);
        openModules(
            this.#modules,
            (module) => {
                this.#onModuleChanged(module);
            },
            error,
        );
    }

    search(query: string): void {
        this.#query = query;
        this.#answered = this.#compute(query);
    }

    answer(): Answer {
        return this.#answered;
    }

    near(): PlacedResult[] {
        if (this.#query === null) return [];
        return rankNearCommands(this.#query, this.#listed()).flatMap(({ command, tier }) =>
            this.#placed(command, tier, []),
        );
    }

    resolve(id: string): PlacedResult | null {
        const module = this.#modules.find((candidate) => commandResultId(candidate.id) === id);
        if (module === undefined) return null;
        const state = this.#read(module);
        if (state === null) return null;
        return { item: this.#item(module, state, []), at: { kind: 'row', tier: Tier.NamePrefix } };
    }

    close(): void {
        this.#changed = null;
        this.#query = null;
        this.#answered = { results: [], progress: SETTLED };
        this.#items.clear();
        this.#states.clear();
        releaseModules(this.#modules, 'close', error);
    }

    destroy(): void {
        releaseModules(this.#modules, 'destroy', error);
    }

    #read(module: ModuleCalls): CommandState | null {
        const state = readState(module, error);
        this.#states.set(module.id, state);
        return state;
    }

    // NOTE: docs/architecture.md section 6.4: changed() runs only when the state differs.
    #onModuleChanged(module: ModuleCalls): void {
        const changed = this.#changed;
        if (changed === null) return;
        const before = this.#states.get(module.id);
        if (this.#read(module) === before) return;
        if (this.#query !== null) this.#answered = this.#compute(this.#query);
        changed();
    }

    #compute(query: string): Answer {
        const parsed = parseQuery(query);
        const results = rankCommands(query, this.#listed(), Infinity).flatMap(({ command, tier }) =>
            this.#placed(command, tier, matchRanges(command.name, parsed)),
        );
        return { results, progress: SETTLED };
    }

    #listed(): CommandModule[] {
        return this.#modules.filter((module) => this.#read(module) !== null);
    }

    // Nothing for a module whose state went since it was listed.
    #placed(module: CommandModule, tier: Tier, highlights: readonly TextRange[]): PlacedResult[] {
        const state = this.#states.get(module.id) ?? null;
        if (state === null) return [];
        return [{ item: this.#item(module, state, highlights), at: { kind: 'row', tier } }];
    }

    #item(
        module: CommandModule,
        state: CommandState,
        highlights: readonly TextRange[],
    ): ResultItem<'command'> {
        const id = commandResultId(module.id);
        const description = secondLineText(module, secondLineOf(state, module.ownAction));
        const key = JSON.stringify([state, highlights, description]);
        const slot = JSON.stringify([id, highlights]);
        const known = this.#items.get(slot);
        if (known?.key === key) return known.item;
        const ran = this.#ran;
        const item: ResultItem<'command'> = {
            id,
            kind: 'command',
            name: module.name,
            highlights,
            description,
            ...(module.block === undefined ? {} : { blockLabel: module.block.label }),
            badge: badgeOfState(state),
            gicon: module.icon,
            actions: actionsFor({ kind: 'command', state, ownAction: module.ownAction }),
            activate(action: CommandAction): void {
                module.run(action);
                ran(module, action);
            },
        };
        this.#items.set(slot, { key, item });
        return item;
    }
}
