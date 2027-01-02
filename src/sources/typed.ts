import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { setClipboard } from '../clipboard.js';
import { dbusErrorName } from '../dbus.js';
import { errorCode } from '../error-code.js';
import { actionsFor, type TypedAction } from '../lib/actions.js';
import { warn } from '../lib/log.js';
import { LatestChecks } from '../lib/path-checks.js';
import { showsInFiles } from '../lib/program-types.js';
import { TYPED_ADDRESS_ID, TYPED_PATH_ID } from '../lib/result-id.js';
import { SETTLED } from '../lib/search-status.js';
import { readTyped, type Typed } from '../lib/typed.js';
import { showOsd } from '../osd.js';
import type { Answer, ResultItem, ResultPosition, Source } from '../result.js';
import { type PathFacts, TypedSystem } from '../typed-system.js';

const NOTHING: Answer = { results: [], progress: SETTLED };

function found(item: ResultItem<'typed'>, at: ResultPosition): Answer {
    return { results: [{ item, at }], progress: SETTLED };
}

/**
 * A typed address or path that Enter opens (docs/architecture.md section 10.16). Kompas
 * connects to nothing itself.
 */
export class TypedSource implements Source {
    readonly name = 'typed address';
    readonly #system = new TypedSystem();
    // Cancelled by destroy(), so a check, a launch and a call then end with disable().
    readonly #lifetime = new Gio.Cancellable();
    readonly #checks = new LatestChecks<PathFacts | null>(
        (path) => this.#system.check(path, this.#lifetime),
        (thrown) => {
            warn(`typed path: the check failed (${errorCode(thrown)})`);
        },
    );
    #answered: Answer = NOTHING;
    #changed: (() => void) | null = null;

    constructor() {
        this.#system.load().catch((thrown: unknown) => {
            warn(`typed address: Soup did not load (${errorCode(thrown)})`);
        });
    }

    open(changed: () => void): void {
        this.#changed = changed;
    }

    search(query: string): void {
        this.#drop();
        const typed = readTyped(query, this.#system.home, this.#system);
        if (typed === null) return;
        if (typed.kind === 'address') this.#answered = this.#address(typed);
        else
            this.#checks.ask(typed.path, (facts) => {
                if (facts === null || this.#lifetime.is_cancelled()) return;
                this.#answered = this.#path(typed, facts);
                this.#changed?.();
            });
    }

    answer(): Answer {
        return this.#answered;
    }

    // Nothing of it is recorded, so the empty state never asks for it.
    resolve(): null {
        return null;
    }

    close(): void {
        this.#drop();
        this.#changed = null;
    }

    destroy(): void {
        this.close();
        this.#lifetime.cancel();
    }

    #drop(): void {
        this.#checks.drop();
        this.#answered = NOTHING;
    }

    #address(typed: Extract<Typed, { kind: 'address' }>): Answer {
        const { address } = typed;
        const gicon = Gio.ThemedIcon.new('web-browser-symbolic');
        const item: ResultItem<'typed'> = {
            id: TYPED_ADDRESS_ID,
            kind: 'typed',
            name: address,
            highlights: [],
            description: null,
            badge: null,
            gicon,
            actions: actionsFor({ kind: 'typed', target: 'address', showsFirst: false }),
            activate: (action: TypedAction) => {
                if (action === 'copy-typed') setClipboard(address);
                else this.#open(address, gicon);
            },
        };
        return found(
            item,
            typed.position === 'first'
                ? { kind: 'first' }
                : { kind: 'offered', waits: typed.waits },
        );
    }

    #path(typed: Extract<Typed, { kind: 'path' }>, facts: PathFacts): Answer {
        const showsFirst = showsInFiles(facts);
        const item: ResultItem<'typed'> = {
            id: TYPED_PATH_ID,
            kind: 'typed',
            name: typed.typed,
            highlights: [],
            description: null,
            badge: null,
            gicon: facts.icon,
            actions: actionsFor({ kind: 'typed', target: 'path', showsFirst }),
            activate: (action: TypedAction) => {
                switch (action) {
                    case 'open-typed':
                        this.#open(facts.uri, facts.icon);
                        return;
                    case 'show-typed':
                        this.#show(facts, showsFirst);
                        return;
                    case 'copy-typed':
                        setClipboard(typed.path);
                        return;
                }
            },
        };
        return found(item, { kind: 'first' });
    }

    #open(uri: string, icon: Gio.Icon): void {
        this.#system.open(uri, this.#lifetime, () => {
            showOsd(icon, _('Could not open'));
        });
    }

    // NOTE: a file that Enter must not open (docs/architecture.md section 10.16) is not opened
    // when Show in Files fails either, so its folder is. No specification governs this.
    #show(facts: PathFacts, showsFirst: boolean): void {
        this.#system.showInFiles(facts.uri, this.#lifetime).catch((thrown: unknown) => {
            if (this.#lifetime.is_cancelled()) return;
            const instead = showsFirst ? 'its folder' : 'it';
            warn(
                `typed path: Show in Files failed: ${dbusErrorName(thrown)}; opening ${instead} instead`,
            );
            const uri = showsFirst ? this.#system.parentOf(facts.uri) : facts.uri;
            if (uri === null) showOsd(facts.icon, _('Could not open'));
            else this.#open(uri, facts.icon);
        });
    }
}
