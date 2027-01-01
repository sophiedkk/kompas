import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { addressParts } from '../address-parts.js';
import { warn } from '../lib/log.js';
import { matchRanges, parseQuery, type TextRange } from '../lib/match.js';
import { CARD_ROWS } from '../lib/merge.js';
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
import type { Answer, PlacedResult, ResultCard, ResultItem, Source } from '../result.js';

const NOTHING: Answer = { results: [], progress: SETTLED };

function idOf(link: QuickLink): string {
    const checksum = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, link.address, -1);
    if (checksum === null) throw new Error('SHA-256 is not available');
    return linkResultId(checksum);
}

// The card's heading names the kind, so the description is only the keyword (section 10.7).
function shownKeyword(link: QuickLink): string | null {
    return link.keyword === '' ? null : `!${link.keyword}`;
}

// No specification governs the icon: our own design.
function icon(): Gio.Icon {
    return Gio.ThemedIcon.new('web-browser-symbolic');
}

// NOTE: docs/architecture.md section 5.10: the card of the quick links.
function linksCard(): ResultCard {
    const gicon = Gio.ThemedIcon.new('insert-link-symbolic');
    return { id: 'quick-links', heading: { name: _('Quick Links'), gicon } };
}

/**
 * Quick link rows (docs/architecture.md section 10.7): behind `!` the search through a link or
 * all links of a keyword, and otherwise at most five links whose name matches, in one card.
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
        const at = { kind: 'card' as const, card: linksCard() };
        const behind = prefixed === null ? [] : this.#behindPrefix(prefixed);
        const listed = new Set(behind.map((item) => item.id));
        const parsed = parseQuery(query);
        const named = rankLinks(query, this.#links ?? [])
            .map(({ link }) => this.#item(link, matchRanges(link.name, parsed)))
            .filter((item) => !listed.has(item.id))
            .slice(0, CARD_ROWS);
        const results = [...behind, ...named].map((item) => ({ item, at }));
        this.#answered = { results, progress: SETTLED };
    }

    answer(): Answer {
        return this.#answered;
    }

    // NOTE: docs/architecture.md section 10.10: a result resolves with the popup closed too.
    resolve(id: string): PlacedResult | null {
        const links = this.#links ?? this.#read().links;
        const link = links.find((candidate) => idOf(candidate) === id);
        if (link === undefined) return null;
        const item = this.#links === null ? this.#create(link, []) : this.#item(link, []);
        return { item, at: { kind: 'card', card: linksCard() } };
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

    #behindPrefix({ keyword, text }: Prefixed): ResultItem[] {
        if (text === '')
            return linksByKeyword(keyword, this.#links ?? []).map((link) => this.#item(link, []));
        const link = searchLinkFor(keyword, this.#links ?? []);
        return link === null ? [] : [this.#searchItem(link, text)];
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
            description: shownKeyword(link),
            badge: null,
            gicon: icon(),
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
