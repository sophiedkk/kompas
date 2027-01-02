import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { setClipboard } from '../clipboard.js';
import { dbusErrorName } from '../dbus.js';
import { actionsFor, type AnswerAction } from '../lib/actions.js';
import { type CalculatorAnswer, pickAnswer } from '../lib/answer.js';
import { error, warn } from '../lib/log.js';
import { orderMetas, type ResultMeta, searchTerms } from '../lib/providers.js';
import { ANSWER_ID } from '../lib/result-id.js';
import { type ProviderOutcome, SETTLED } from '../lib/search-status.js';
import type { ActionContext, Answer, ResultItem, Source } from '../result.js';
import { asksCalculator, CALCULATOR_BUS_NAME, forCalculator } from './calculator.js';
import {
    activateResult,
    callProvider,
    discoverProviders,
    isCancelled,
    isNotRunning,
    type Provider,
    SETTINGS_SCHEMA,
} from './provider-client.js';
import { readIds, readMetas } from './provider-metas.js';
import { releaseSettings } from '../release-settings.js';

const NOTHING: Answer = { results: [], progress: SETTLED };
const PENDING: Answer = { results: [], progress: { starting: false, outcomes: ['pending'] } };

/** One calculation: the provider asked, the terms it got and the line you typed. */
interface Question {
    readonly provider: Provider;
    readonly terms: readonly string[];
    readonly typed: string;
    readonly cancellable: Gio.Cancellable;
}

function settled(outcome: ProviderOutcome, item: ResultItem | null): Answer {
    return {
        results: item === null ? [] : [{ item, at: { kind: 'first' } }],
        progress: { starting: false, outcomes: [outcome] },
    };
}

/**
 * The answer row (docs/architecture.md section 10.6): for a query that looks like a
 * calculation it asks GNOME Calculator's search provider at once and lists its answer first.
 */
export class AnswerSource implements Source {
    readonly name = 'answer';
    readonly #settings = new Gio.Settings({ schema_id: SETTINGS_SCHEMA });
    // Cancelled by destroy(), so a call an action started ends with disable().
    readonly #lifetime = new Gio.Cancellable();
    #query: Gio.Cancellable | null = null;
    // Undefined until the first calculation of an opening, null without an enabled Calculator.
    #calculator: Provider | null | undefined;
    #answered: Answer = NOTHING;
    #changed: (() => void) | null = null;

    open(changed: () => void): void {
        this.#changed = changed;
    }

    /** Drops the last answer at once, so Enter never pastes the answer to an earlier text. */
    search(query: string): void {
        this.#drop();
        if (!asksCalculator(query)) return;
        const provider = this.#find();
        if (provider === null) return;
        const cancellable = new Gio.Cancellable();
        this.#query = cancellable;
        this.#answered = PENDING;
        const terms = searchTerms(forCalculator(query));
        const typed = searchTerms(query).join(' ');
        this.#ask({ provider, terms, typed, cancellable }).catch((thrown: unknown) => {
            error(`answer: ${dbusErrorName(thrown)}`);
        });
    }

    answer(): Answer {
        return this.#answered;
    }

    // An answer is never recorded, so the empty state never asks for it.
    resolve(): null {
        return null;
    }

    close(): void {
        this.#drop();
        this.#changed = null;
        this.#calculator = undefined;
    }

    destroy(): void {
        this.close();
        this.#lifetime.cancel();
        releaseSettings(this.#settings);
    }

    // Read once per opening, a missing Calculator included (docs/architecture.md section 6.3).
    #find(): Provider | null {
        if (this.#calculator === undefined)
            this.#calculator =
                discoverProviders(this.#settings).find(
                    (provider) => provider.busName === CALCULATOR_BUS_NAME,
                ) ?? null;
        return this.#calculator;
    }

    #drop(): void {
        this.#query?.cancel();
        this.#query = null;
        this.#answered = NOTHING;
    }

    #settle(cancellable: Gio.Cancellable, answer: Answer): void {
        if (cancellable.is_cancelled()) return;
        this.#answered = answer;
        this.#changed?.();
    }

    async #ask(question: Question): Promise<void> {
        const { provider, cancellable } = question;
        try {
            const found = await this.#solve(question);
            if (cancellable.is_cancelled()) return;
            const item = found === null ? null : this.#item(question, found);
            this.#settle(cancellable, settled('answered', item));
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled() || isCancelled(thrown)) return;
            if (!isNotRunning(provider, thrown))
                warn(`answer: ${provider.desktopId} failed: ${dbusErrorName(thrown)}`);
            this.#settle(cancellable, settled('failed', null));
        }
    }

    async #solve(question: Question): Promise<CalculatorAnswer<ResultMeta> | null> {
        const { provider, terms, cancellable } = question;
        const found = await callProvider(
            provider,
            {
                method: 'GetInitialResultSet',
                parameters: new GLib.Variant('(as)', [[...terms]]),
                replyType: '(as)',
            },
            cancellable,
        );
        const ids = readIds(found);
        if (ids.length === 0 || cancellable.is_cancelled()) return null;
        const metas = await callProvider(
            provider,
            {
                method: 'GetResultMetas',
                parameters: new GLib.Variant('(as)', [ids]),
                replyType: '(aa{sv})',
            },
            cancellable,
        );
        return pickAnswer(orderMetas(ids, readMetas(metas)));
    }

    #item(question: Question, found: CalculatorAnswer<ResultMeta>): ResultItem<'answer'> {
        const { provider, terms, typed } = question;
        const { answer, clipboardText, open } = found;
        const lifetime = this.#lifetime;
        return {
            id: ANSWER_ID,
            kind: 'answer',
            name: clipboardText,
            highlights: [],
            description: typed,
            badge: null,
            // No specification governs this: our own design. The app's icon says who computed it.
            gicon: provider.icon,
            group: null,
            actions: actionsFor({ kind: 'answer', canOpen: open !== null }),
            ...(open === null ? {} : { calculatorLabel: open.name }),
            activate(action: AnswerAction, context: ActionContext): void {
                switch (action) {
                    case 'paste-answer':
                        context.pasteBack(clipboardText);
                        return;
                    case 'copy-answer':
                        // NOTE: docs/architecture.md section 7.2: Copy calls ActivateResult
                        // first, so Calculator's notification confirms it.
                        activateResult(provider, { id: answer.id, terms }, lifetime);
                        setClipboard(clipboardText);
                        return;
                    case 'open-calculator':
                        if (open !== null)
                            activateResult(provider, { id: open.id, terms }, lifetime);
                        return;
                }
            },
        };
    }
}
