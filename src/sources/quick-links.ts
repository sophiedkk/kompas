import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { addressParts } from '../address-parts.js';
import { warn } from '../lib/log.js';
import { matchRanges, type TextRange } from '../lib/match.js';
import type { Placed } from '../lib/merge.js';
import {
    linkAddress,
    linksByKeyword,
    linkSearchLabel,
    parseEntries,
    parsePrefixed,
    type Prefixed,
    type QuickLink,
    rankLinks,
    type ReadLinks,
    readLinks,
    searchLinkFor,
} from '../lib/quick-links.js';
import { LINK_SEARCH_ID, linkResultId } from '../lib/result-id.js';
import { SETTLED } from '../lib/search-status.js';
import { QUICK_LINKS_KEY } from '../lib/settings.js';
import { openAddress } from '../open-address.js';
import type { Answer, ResultItem, Source } from '../result.js';

const NOTHING: Answer = { results: [], progress: SETTLED };

function idOf(link: QuickLink): string {
    const checksum = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, link.address, -1);
    if (checksum === null) throw new Error('SHA-256 is not available');
    return linkResultId(checksum);
}

// No specification governs the separator or the icon: our own design.
function secondLine(link: QuickLink): string {
    return link.keyword === '' ? _('Quick link') : `${_('Quick link')} · !${link.keyword}`;
}

function icon(): Gio.Icon {
    return Gio.ThemedIcon.new('web-browser-symbolic');
}

/**
 * Quick link rows (docs/architecture.md section 10.7): behind `!` the search through a link or
 * the links of a keyword, listed first, and otherwise the links whose name matches.
 */
export class QuickLinkSource implements Source {
    readonly name = 'quick links';
    readonly #settings: Gio.Settings;
    // Cancelled by destroy(), so a launch still running then ends with disable().
    readonly #cancellable = new Gio.Cancellable();
    // Read once per opening, so the skipped links are logged once and not on each keystroke.
    // Null while the popup is closed.
    #links: readonly QuickLink[] | null = null;
    #answered: Answer = NOTHING;
    // A result is the same object while its highlights stay the same (section 6.4).
    readonly #items = new Map<
        string,
        { readonly key: string; readonly item: ResultItem<'link'> }
    >();

    constructor(settings: Gio.Settings) {
        this.#settings = settings;
    }

    open(): void {
        const { links, skipped } = this.#read();
        this.#links = links;
        // A count only: a name or an address is the user's own.
        if (skipped > 0) warn(`quick links: skipped ${String(skipped)} invalid links`);
    }

    search(query: string): void {
        const prefixed = parsePrefixed(query);
        const first = prefixed === null ? [] : this.#behindPrefix(prefixed);
        const listed = new Set(first.map(({ item }) => item.id));
        const named = rankLinks(query, this.#links ?? []).flatMap(({ link, tier }) => {
            const item = this.#item(link, matchRanges(link.name, query));
            return listed.has(item.id) ? [] : [{ item, at: { kind: 'match' as const, tier } }];
        });
        this.#answered = { results: [...first, ...named], progress: SETTLED };
    }

    answer(): Answer {
        return this.#answered;
    }

    // NOTE: docs/architecture.md section 10.10: a result resolves with the popup closed too.
    resolve(id: string): ResultItem | null {
        const links = this.#links ?? this.#read().links;
        const link = links.find((candidate) => idOf(candidate) === id);
        if (link === undefined) return null;
        return this.#links === null ? this.#create(link, []) : this.#item(link, []);
    }

    close(): void {
        this.#links = null;
        this.#answered = NOTHING;
        this.#items.clear();
    }

    destroy(): void {
        this.#cancellable.cancel();
    }

    #read(): ReadLinks {
        const value: unknown = this.#settings.get_value(QUICK_LINKS_KEY).deepUnpack();
        return readLinks(parseEntries(value), addressParts);
    }

    #behindPrefix({ keyword, text }: Prefixed): Placed<ResultItem>[] {
        const at = { kind: 'first' as const };
        if (text === '')
            return linksByKeyword(keyword, this.#links ?? []).map((link) => ({
                item: this.#item(link, []),
                at,
            }));
        const link = searchLinkFor(keyword, this.#links ?? []);
        return link === null ? [] : [{ item: this.#searchItem(link, text), at }];
    }

    #item(link: QuickLink, highlights: readonly TextRange[]): ResultItem<'link'> {
        const id = idOf(link);
        const key = JSON.stringify(highlights);
        const known = this.#items.get(id);
        if (known?.key === key) return known.item;
        const item = this.#create(link, highlights);
        this.#items.set(id, { key, item });
        return item;
    }

    #create(link: QuickLink, highlights: readonly TextRange[]): ResultItem<'link'> {
        const id = idOf(link);
        return {
            id,
            kind: 'link',
            name: link.name,
            highlights,
            description: secondLine(link),
            badge: null,
            gicon: icon(),
            group: null,
            actions: ['open', 'set-alias', 'set-hotkey'],
            activate: () => {
                this.#open(link, '');
            },
        };
    }

    #searchItem(link: QuickLink, text: string): ResultItem<'link'> {
        return {
            id: LINK_SEARCH_ID,
            kind: 'link',
            name: linkSearchLabel(_('Search %1$s for “%2$s”'), link.name, text),
            highlights: [],
            description: null,
            badge: null,
            gicon: icon(),
            group: null,
            actions: ['search-link'],
            activate: () => {
                this.#open(link, text);
            },
        };
    }

    #open(link: QuickLink, text: string): void {
        const address = linkAddress(link, text, addressParts);
        openAddress(address, this.#cancellable, 'quick links');
    }
}
