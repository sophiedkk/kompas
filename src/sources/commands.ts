import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import type { CommandModule } from '../commands/command.js';
import { actionsFor, type CommandAction, type CommandState } from '../lib/actions.js';
import { badgeOf, rankCommands, secondLineOf } from '../lib/commands.js';
import { contained } from '../lib/contain.js';
import { error } from '../lib/log.js';
import { matchRanges, type TextRange } from '../lib/match.js';
import { commandResultId } from '../lib/result-id.js';
import { SETTLED } from '../lib/search-status.js';
import type { Answer, ResultItem, Source } from '../result.js';

function secondLineText(action: CommandAction | null): string | null {
    switch (action) {
        case 'turn-on':
            return _('Turn on');
        case 'turn-off':
            return _('Turn off');
        case null:
            return null;
    }
}

function badgeText(badge: 'on' | 'off' | null): string | null {
    switch (badge) {
        case 'on':
            return _('On');
        case 'off':
            return _('Off');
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
    #changed: (() => void) | null = null;
    #query: string | null = null;
    #answered: Answer = { results: [], progress: SETTLED };
    // The state each module had when it was read last, so a signal without a new state is dropped.
    readonly #states = new Map<string, CommandState | null>();
    // A result is the same object while its state and highlights stay the same (section 6.4).
    readonly #items = new Map<
        string,
        { readonly key: string; readonly item: ResultItem<'command'> }
    >();

    constructor(modules: readonly CommandModule[]) {
        this.#modules = modules;
    }

    open(changed: () => void): void {
        this.#changed = changed;
        for (const module of this.#modules) {
            this.#read(module);
            module.open(() => {
                this.#onModuleChanged(module);
            });
        }
    }

    search(query: string): void {
        this.#query = query;
        this.#answered = this.#compute(query);
    }

    answer(): Answer {
        return this.#answered;
    }

    resolve(id: string): ResultItem | null {
        const module = this.#modules.find((candidate) => commandResultId(candidate.id) === id);
        if (module === undefined) return null;
        const state = this.#read(module);
        return state === null ? null : this.#item(module, state, []);
    }

    close(): void {
        this.#changed = null;
        this.#query = null;
        this.#answered = { results: [], progress: SETTLED };
        this.#items.clear();
        this.#states.clear();
        for (const module of this.#modules) {
            contained(
                `${module.id} close`,
                () => {
                    module.close();
                },
                undefined,
                error,
            );
        }
    }

    destroy(): void {
        for (const module of this.#modules) {
            contained(
                `${module.id} destroy`,
                () => {
                    module.destroy();
                },
                undefined,
                error,
            );
        }
    }

    #read(module: CommandModule): CommandState | null {
        const state = module.state();
        this.#states.set(module.id, state);
        return state;
    }

    // NOTE: docs/architecture.md section 6.4: changed() runs only when the state differs.
    #onModuleChanged(module: CommandModule): void {
        const changed = this.#changed;
        if (changed === null) return;
        const before = this.#states.get(module.id);
        if (this.#read(module) === before) return;
        if (this.#query !== null) this.#answered = this.#compute(this.#query);
        changed();
    }

    #compute(query: string): Answer {
        const listed = this.#modules.filter((module) => this.#read(module) !== null);
        const results = rankCommands(query, listed, Infinity).flatMap(({ command, tier }) => {
            const state = this.#states.get(command.id) ?? null;
            if (state === null) return [];
            const item = this.#item(command, state, matchRanges(command.name, query));
            return [{ item, at: { kind: 'match' as const, tier } }];
        });
        return { results, progress: SETTLED };
    }

    #item(
        module: CommandModule,
        state: CommandState,
        highlights: readonly TextRange[],
    ): ResultItem<'command'> {
        const id = commandResultId(module.id);
        const key = JSON.stringify([state, highlights]);
        const known = this.#items.get(id);
        if (known?.key === key) return known.item;
        const item: ResultItem<'command'> = {
            id,
            kind: 'command',
            name: module.name,
            group: null,
            highlights,
            description: secondLineText(secondLineOf(state)),
            badge: badgeText(badgeOf(state)),
            gicon: module.icon,
            actions: actionsFor({ kind: 'command', state }),
            activate(action: CommandAction): void {
                module.run(action);
            },
        };
        this.#items.set(id, { key, item });
        return item;
    }
}
