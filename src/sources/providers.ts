import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { setClipboard } from '../clipboard.js';
import { dbusCall, dbusErrorName } from '../dbus.js';
import { actionsFor, FILES_DESKTOP_ID, type ProviderAction } from '../lib/actions.js';
import { loggableId } from '../lib/contain.js';
import { error, warn } from '../lib/log.js';
import { matchRanges, wholeQuery } from '../lib/match.js';
import { CARD_ROWS } from '../lib/merge.js';
import {
    countBeyond,
    cutHits,
    isSubsearch,
    type MoreResults,
    orderMetas,
    type ResultMeta,
    sameTerms,
    searchTerms,
    shownIds,
} from '../lib/providers.js';
import { providerResultId } from '../lib/result-id.js';
import type { ProviderOutcome } from '../lib/search-status.js';
import { snippetQuery } from '../lib/snippets.js';
import { showOsd } from '../osd.js';
import type { ActionContext, Answer, CardSearch, ResultItem, Source } from '../result.js';
import { asksCalculator, CALCULATOR_BUS_NAME } from './calculator.js';
import { FileIndex } from './file-index.js';
import { fileMeta, localPath } from './file-rows.js';
import {
    activateResult,
    callProvider,
    discoverProviders,
    isCancelled,
    isNotRunning,
    launchSearch,
    type Provider,
    SETTINGS_SCHEMA,
} from './provider-client.js';
import { type IconMeta, readIds, readMetas } from './provider-metas.js';

// NOTE: MAX_LIST_SEARCH_RESULTS_ROWS in js/ui/search.js (tag 51.2): the overview shows
// 5 rows per list provider, and Kompas gives each of its cards as many.
// NOTE: docs/architecture.md section 6.3: js/ui/search.js (tag 51.2) waits 150 ms before
// it calls providers; Kompas restarts the wait on each keystroke. Our own design.
const DELAY_MS = 150;

interface ResultSet {
    readonly terms: readonly string[];
    readonly ids: readonly string[];
}

// NOTE: docs/architecture.md section 7.1: ShowItems(uris, startup id) of
// org.freedesktop.FileManager1 opens each URI's folder with the item selected
// (data/freedesktop-dbus-interfaces.xml, Nautilus tag 51.2).
function showItems(uri: string, cancellable: Gio.Cancellable): Promise<GLib.Variant> {
    return dbusCall({
        name: 'org.freedesktop.FileManager1',
        path: '/org/freedesktop/FileManager1',
        interfaceName: 'org.freedesktop.FileManager1',
        method: 'ShowItems',
        parameters: new GLib.Variant('(ass)', [[uri], '']),
        replyType: '()',
        cancellable,
    });
}

function chooseActions(
    provider: Provider,
    meta: ResultMeta,
    clipboardText: string | null,
): readonly ProviderAction[] {
    const scheme = GLib.Uri.peek_scheme(meta.id);
    return actionsFor({
        kind: 'provider',
        desktopId: provider.desktopId,
        scheme,
        // NOTE: docs/architecture.md section 7.1: Copy Path needs a local path; get_path()
        // returns null for trash:/// and most remote URIs.
        hasPath: scheme !== null && localPath(Gio.File.new_for_uri(meta.id)) !== null,
        hasClipboardText: clipboardText !== null,
    });
}

/**
 * Results from GNOME search providers over D-Bus (docs/architecture.md section 6.3), one
 * group per provider. Results arrive after `search()` returns, and each arrival calls the
 * `changed` that `open()` received.
 */
export class ProviderSource implements Source {
    readonly name = 'providers';
    readonly #settings = new Gio.Settings({ schema_id: SETTINGS_SCHEMA });
    #lifetime = new Gio.Cancellable();
    #query: Gio.Cancellable | null = null;
    #delay = 0;
    #providers: Provider[] | null = null;
    #terms: readonly string[] = [];
    #groups = new Map<Provider, ResultItem[]>();
    // What each group's heading opens, by card id (section 5.11).
    #searches = new Map<string, CardSearch>();
    #outcomes = new Map<Provider, ProviderOutcome>();
    #answers = new Map<Provider, ResultSet>();
    #changed: (() => void) | null = null;
    readonly #index = new FileIndex();
    // The index failed in this opening, so the Files provider answers until the popup closes.
    #indexFailed = false;

    open(changed: () => void): void {
        this.#changed = changed;
    }

    /**
     * Starts the search for `text`. When the terms changed, the providers are asked after a
     * delay, and `changed` is called each time a provider answers or fails. Results for
     * older terms never reach `answer()`.
     */
    search(text: string): void {
        // NOTE: docs/architecture.md section 10.9: a query behind `;` reaches no provider and
        // no file index, so no snippet name goes to another app.
        const terms = snippetQuery(text) === null ? searchTerms(text) : [];
        if (sameTerms(terms, this.#terms)) return;
        this.#cancel();
        this.#terms = terms;
        this.#groups.clear();
        this.#searches.clear();
        this.#outcomes.clear();
        if (terms.length > 0)
            this.#delay = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DELAY_MS, () => {
                this.#delay = 0;
                try {
                    this.#start();
                } catch (thrown: unknown) {
                    error(`search provider query failed: ${dbusErrorName(thrown)}`);
                }
                // NOTE: docs/architecture.md section 8.1: with no provider to ask, or none
                // left after a failed start, the query is settled now.
                if (this.#outcomes.size === 0) this.#changed?.();
                return GLib.SOURCE_REMOVE;
            });
    }

    /** The provider groups known for the current terms, and how far the providers are. */
    answer(): Answer {
        const providers = this.#providers ?? [];
        return {
            results: providers.flatMap((provider) =>
                (this.#groups.get(provider) ?? []).map((item) => ({
                    item,
                    at: { kind: 'card', card: provider.card },
                })),
            ),
            progress: { starting: this.#delay !== 0, outcomes: [...this.#outcomes.values()] },
            searches: new Map(this.#searches),
        };
    }

    // NOTE: docs/architecture.md section 8.4: a provider result id is valid only for the
    // result set that returned it, so the empty state never resolves one.
    resolve(): null {
        return null;
    }

    /** Drops the current query and its results; the next search discovers providers anew. */
    close(): void {
        this.#cancel();
        this.#changed = null;
        this.#terms = [];
        this.#groups.clear();
        this.#searches.clear();
        this.#outcomes.clear();
        this.#answers.clear();
        this.#providers = null;
        this.#indexFailed = false;
    }

    destroy(): void {
        this.close();
        this.#lifetime.cancel();
        this.#index.destroy();
    }

    #cancel(): void {
        if (this.#delay !== 0) GLib.source_remove(this.#delay);
        this.#delay = 0;
        this.#query?.cancel();
        this.#query = null;
    }

    #start(): void {
        this.#providers ??= discoverProviders(this.#settings);
        const cancellable = new Gio.Cancellable();
        this.#query = cancellable;
        // NOTE: docs/architecture.md section 10.6: the answer row shows Calculator's result
        // for a calculation, so its group does not repeat it.
        const answered = asksCalculator(this.#terms.join(' '));
        const asked = this.#providers.filter(
            (provider) => !(answered && provider.busName === CALCULATOR_BUS_NAME),
        );
        for (const provider of asked) this.#outcomes.set(provider, 'pending');
        for (const provider of asked)
            (provider.desktopId === FILES_DESKTOP_ID
                ? this.#askFiles(provider, this.#terms, cancellable)
                : this.#ask(provider, this.#terms, cancellable)
            )
                .then((outcome) => {
                    this.#settle(provider, outcome, cancellable);
                })
                .catch((thrown: unknown) => {
                    error(`search provider ${provider.desktopId}: ${dbusErrorName(thrown)}`);
                });
    }

    // A provider settles once per query; an answer for older terms changes nothing.
    #settle(provider: Provider, outcome: ProviderOutcome, cancellable: Gio.Cancellable): void {
        if (cancellable.is_cancelled()) return;
        this.#outcomes.set(provider, outcome);
        this.#changed?.();
    }

    // NOTE: docs/architecture.md section 6.5: the index answers for the Files provider, which
    // is asked for the same words when the index can't.
    async #askFiles(
        provider: Provider,
        terms: readonly string[],
        cancellable: Gio.Cancellable,
    ): Promise<ProviderOutcome> {
        if (!this.#indexFailed) {
            // One more than the card lists, so the heading can say there is more (section 5.11).
            const hits = await this.#index.search(terms, CARD_ROWS + 1, cancellable);
            if (cancellable.is_cancelled()) return 'failed';
            if (hits !== null) {
                const { shown, more } = cutHits(hits, CARD_ROWS);
                const items = shown.map((hit) => this.#toItem(provider, fileMeta(hit), terms));
                this.#setGroup(
                    provider,
                    items.map((item) => ({ ...item, shortensInMiddle: true })),
                    { terms, more },
                );
                return 'answered';
            }
            this.#indexFailed = true;
        }
        return this.#ask(provider, terms, cancellable);
    }

    // NOTE: _doProviderSearch in js/ui/search.js (tag 51.2) ends a provider's search in a
    // `finally`, so a provider that fails counts as done, as one that times out does here.
    async #ask(
        provider: Provider,
        terms: readonly string[],
        cancellable: Gio.Cancellable,
    ): Promise<ProviderOutcome> {
        const previous = this.#answers.get(provider);
        const subsearch = previous !== undefined && isSubsearch(previous.terms, terms);
        const method = subsearch ? 'GetSubsearchResultSet' : 'GetInitialResultSet';
        try {
            const reply = await callProvider(
                provider,
                {
                    method,
                    parameters: subsearch
                        ? new GLib.Variant('(asas)', [[...previous.ids], [...terms]])
                        : new GLib.Variant('(as)', [[...terms]]),
                    replyType: '(as)',
                },
                cancellable,
            );
            if (cancellable.is_cancelled()) return 'failed';
            const ids = readIds(reply);
            this.#answers.set(provider, { terms, ids });
            const shown = shownIds(ids, CARD_ROWS);
            if (shown.length === 0) return 'answered';
            const metas = await callProvider(
                provider,
                {
                    method: 'GetResultMetas',
                    parameters: new GLib.Variant('(as)', [shown]),
                    replyType: '(aa{sv})',
                },
                cancellable,
            );
            if (cancellable.is_cancelled()) return 'failed';
            const items = orderMetas(shown, readMetas(metas)).map((meta) =>
                this.#toItem(provider, meta, terms),
            );
            this.#setGroup(provider, items, { terms, more: countBeyond(ids, shown) });
            return 'answered';
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled() || isCancelled(thrown) || isNotRunning(provider, thrown))
                return 'failed';
            warn(
                `search provider ${provider.desktopId}: ${method} failed: ${dbusErrorName(thrown)}`,
            );
            return 'failed';
        }
    }

    #setGroup(
        provider: Provider,
        items: ResultItem[],
        found: { readonly terms: readonly string[]; readonly more: MoreResults },
    ): void {
        this.#groups.set(provider, items);
        this.#searches.set(provider.card.id, {
            ...found,
            launch: (terms) => {
                this.#launchSearch(provider, terms);
            },
        });
    }

    // NOTE: docs/architecture.md section 5.11: the lifetime's cancellable, because the query's
    // ends as the popup closes. No specification governs the OSD: our own design.
    #launchSearch(provider: Provider, terms: readonly string[]): void {
        launchSearch(provider, terms, this.#lifetime, () => {
            showOsd(
                provider.icon ?? new Gio.ThemedIcon({ name: 'application-x-executable' }),
                _('Could not open %s').replace('%s', () => provider.name),
            );
        });
    }

    #toItem(
        provider: Provider,
        meta: ResultMeta & IconMeta,
        terms: readonly string[],
    ): ResultItem<'provider'> {
        const id = providerResultId(provider.desktopId, meta.id);
        // NOTE: SearchResult.activate in js/ui/search.js (tag 51.2) copies clipboardText only
        // when it is set and not empty.
        const clipboardText =
            meta.clipboardText !== null && meta.clipboardText !== '' ? meta.clipboardText : null;
        const lifetime = this.#lifetime;
        // NOTE: SearchResult.activate in js/ui/search.js (tag 51.2) calls ActivateResult,
        // then copies clipboardText (docs/architecture.md section 7.3).
        const activate = (): void => {
            activateResult(provider, { id: meta.id, terms }, lifetime);
            if (clipboardText !== null) setClipboard(clipboardText);
        };
        return {
            id,
            kind: 'provider',
            name: meta.name,
            // NOTE: docs/architecture.md section 5.2: a provider matches names its own way, so
            // the row bolds the terms as one query. No specification governs this: our own design.
            highlights: matchRanges(meta.name, wholeQuery(terms.join(' '))),
            description: meta.description,
            badge: null,
            gicon: meta.icon ?? provider.icon,
            actions: chooseActions(provider, meta, clipboardText),
            appName: provider.name,
            activate: this.#actionRunner(
                { id, meta, clipboardText },
                {
                    activateResult: activate,
                    launchSearch: () => {
                        this.#launchSearch(provider, terms);
                    },
                },
            ),
        };
    }

    #actionRunner(
        result: {
            readonly id: string;
            readonly meta: ResultMeta;
            readonly clipboardText: string | null;
        },
        calls: { readonly activateResult: () => void; readonly launchSearch: () => void },
    ): (action: ProviderAction, context: ActionContext) => void {
        const { id, meta, clipboardText } = result;
        const { activateResult, launchSearch } = calls;
        const lifetime = this.#lifetime;
        return (action, context): void => {
            switch (action) {
                case 'open':
                case 'copy':
                    activateResult();
                    return;
                case 'paste':
                    // NOTE: docs/architecture.md section 7.2: paste back skips
                    // ActivateResult, which in Calculator and Characters only copies.
                    if (clipboardText !== null) context.pasteBack(clipboardText);
                    return;
                case 'show-in-files':
                    showItems(meta.id, lifetime).catch((thrown: unknown) => {
                        if (isCancelled(thrown)) return;
                        warn(
                            `${loggableId(id)}: Show in Files failed: ${dbusErrorName(thrown)}; opening instead`,
                        );
                        activateResult();
                    });
                    return;
                case 'launch-search':
                    launchSearch();
                    return;
                case 'toggle-preview':
                    // The popup runs this one and never calls activate (section 5.9).
                    return;
                case 'copy-path': {
                    const path = localPath(Gio.File.new_for_uri(meta.id));
                    if (path !== null) setClipboard(path);
                    return;
                }
            }
        };
    }
}
