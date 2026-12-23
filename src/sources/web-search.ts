import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { addressParts } from '../address-parts.js';
import { foldQuery } from '../lib/history.js';
import { error, warn } from '../lib/log.js';
import { WEB_SEARCH_ID } from '../lib/result-id.js';
import { SETTLED } from '../lib/search-status.js';
import { WEB_SEARCH_URL_KEY } from '../lib/settings.js';
import { searchAddress, searchLabel } from '../lib/web-search.js';
import type { Answer, ResultItem, Source } from '../result.js';

const NOTHING: Answer = { results: [], progress: SETTLED };

// The domain and code only: a message can hold the address, and with it the query.
function domainAndCode(thrown: unknown): string {
    if (thrown instanceof GLib.Error)
        return `${GLib.quark_to_string(thrown.domain)} ${String(thrown.code)}`;
    return 'unknown error';
}

/**
 * The "Search the web for" row (docs/architecture.md section 10.3): one result, placed last,
 * for every query that does not fold to nothing.
 */
export class WebSearchSource implements Source {
    readonly name = 'web search';
    readonly #settings: Gio.Settings;
    // Cancelled by destroy(), so a launch still running then ends with disable().
    readonly #cancellable = new Gio.Cancellable();
    #answered: Answer = NOTHING;

    constructor(settings: Gio.Settings) {
        this.#settings = settings;
    }

    open(): void {
        // The row follows no live state.
    }

    search(query: string): void {
        this.#answered =
            foldQuery(query) === ''
                ? NOTHING
                : {
                      results: [{ item: this.#item(query), at: { kind: 'last' } }],
                      progress: SETTLED,
                  };
    }

    answer(): Answer {
        return this.#answered;
    }

    // The row is never recorded, so the empty state never asks for it.
    resolve(): ResultItem | null {
        return null;
    }

    close(): void {
        this.#answered = NOTHING;
    }

    destroy(): void {
        this.#cancellable.cancel();
    }

    #item(query: string): ResultItem<'web'> {
        return {
            id: WEB_SEARCH_ID,
            kind: 'web',
            name: searchLabel(_('Search the web for “%s”'), query),
            highlights: [],
            description: null,
            badge: null,
            gicon: Gio.ThemedIcon.new('system-search-symbolic'),
            group: null,
            actions: ['search-web'],
            activate: () => {
                this.#openSearch(query);
            },
        };
    }

    #openSearch(query: string): void {
        const address = searchAddress(
            {
                query,
                template: this.#settings.get_string(WEB_SEARCH_URL_KEY),
                fallback: this.#defaultTemplate(),
            },
            addressParts,
            () => {
                warn(`web search: the ${WEB_SEARCH_URL_KEY} setting is invalid; using the default`);
            },
        );
        // NOTE: docs/architecture.md section 10.3: the context is the one network.js makes
        // (js/ui/status/network.js, tag 51.2), so the browser gets a startup notification.
        const context = global.create_app_launch_context(global.get_current_time(), -1);
        const cancellable = this.#cancellable;
        Gio.AppInfo.launch_default_for_uri_async(address, context, cancellable, (_app, result) => {
            try {
                Gio.AppInfo.launch_default_for_uri_finish(result);
            } catch (thrown: unknown) {
                if (!cancellable.is_cancelled())
                    error(`web search: cannot open the address (${domainAndCode(thrown)})`);
            }
        });
    }

    #defaultTemplate(): string {
        // NOTE: docs/architecture.md section 9.1: the schema holds the one copy of the default.
        const value: unknown = this.#settings.get_default_value(WEB_SEARCH_URL_KEY)?.unpack();
        if (typeof value !== 'string') throw new Error(`${WEB_SEARCH_URL_KEY} has no default`);
        return value;
    }
}
