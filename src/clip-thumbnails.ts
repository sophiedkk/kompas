import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import { errorCode } from './error-code.js';
import { contained } from './lib/contain.js';
import { error, warn } from './lib/log.js';
import { decodePicture, type Thumbnail } from './preview-file.js';
import type { Picture, ResultItem } from './result.js';
import { boxInList } from './row-position.js';
import { SignalTracker } from './signal-tracker.js';

interface Watched {
    readonly id: string;
    readonly picture: Picture;
    readonly bin: St.Bin;
}

/**
 * The thumbnails of the image rows (docs/architecture.md section 10.12): decoded from memory
 * for the rows on screen, one at a time, and dropped by `clear()`.
 */
export class ClipThumbnails {
    readonly #scroll: St.ScrollView;
    readonly #list: St.BoxLayout;
    readonly #tracker = new SignalTracker();
    readonly #rows = new Map<St.Widget, Watched>();
    // By the picture object, so a removed item's thumbnail goes with it. Null for a picture that
    // could not be decoded, which is not tried again.
    #decoded = new WeakMap<Picture, Thumbnail | null>();
    #decoding: Gio.Cancellable | null = null;
    #idle = 0;

    /** `list` holds the rows, and `scroll` scrolls it. */
    constructor(scroll: St.ScrollView, list: St.BoxLayout) {
        this.#scroll = scroll;
        this.#list = list;
        for (const signal of ['notify::value', 'changed'] as const) {
            this.#tracker.connect(scroll.vadjustment, signal, () => {
                this.#schedule();
            });
        }
    }

    /** Follows `row`, whose icon slot gets the thumbnail of `item` once it is on screen. */
    watch(row: St.Button, item: ResultItem): void {
        const bin = row
            .get_child()
            ?.get_children()
            .find((part) => part.name === 'kompas-row-icon');
        const { id, picture } = item;
        if (picture === undefined || !(bin instanceof St.Bin)) return;
        const watched = { id, picture, bin };
        this.#rows.set(row, watched);
        this.#tracker.connectToOwned(row, 'destroy', () => {
            this.#rows.delete(row);
        });
        this.#tracker.connectToOwned(row, 'notify::allocation', () => {
            this.#schedule();
        });
        const known = this.#decoded.get(picture);
        if (known !== undefined && known !== null) this.#fill(watched, known);
    }

    /** Cancels the decode and drops every thumbnail. */
    clear(): void {
        this.#decoding?.cancel();
        this.#decoding = null;
        this.#decoded = new WeakMap();
        if (this.#idle !== 0) GLib.source_remove(this.#idle);
        this.#idle = 0;
    }

    destroy(): void {
        this.clear();
        this.#tracker.disconnectAll();
        this.#rows.clear();
    }

    // No actor changes inside an allocation, so the rows are read from an idle callback.
    #schedule(): void {
        if (this.#idle !== 0 || this.#rows.size === 0) return;
        this.#idle = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this.#idle = 0;
            contained(
                'decoding a thumbnail',
                () => {
                    this.#next();
                },
                undefined,
                error,
            );
            return GLib.SOURCE_REMOVE;
        });
    }

    #onScreen(row: St.Widget): boolean {
        const { y1, y2 } = boxInList(row, this.#list);
        const { value, page_size } = this.#scroll.vadjustment;
        // NOTE: a pending relayout makes has_allocation() false, and a row whose box then stays
        // the same notifies nothing, so the last box counts; it is empty before the first layout.
        return y2 > y1 && y2 > value && y1 < value + page_size;
    }

    #next(): void {
        if (this.#decoding !== null) return;
        const wanted = [...this.#rows].find(
            ([row, { picture }]) => !this.#decoded.has(picture) && this.#onScreen(row),
        );
        if (wanted === undefined) return;
        const [, watched] = wanted;
        const cancellable = new Gio.Cancellable();
        this.#decoding = cancellable;
        this.#decode(watched, cancellable).catch((thrown: unknown) => {
            error(`clipboard view: a thumbnail failed: ${errorCode(thrown)}`);
        });
    }

    async #decode(watched: Watched, cancellable: Gio.Cancellable): Promise<void> {
        const theme = watched.bin.get_theme_node();
        const box = {
            width: theme.get_length('-kompas-thumbnail-width'),
            height: theme.get_length('-kompas-thumbnail-height'),
        };
        let thumbnail: Thumbnail | null = null;
        try {
            thumbnail = await decodePicture(watched.picture, box, cancellable);
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled()) return;
            warn(`clipboard view: the thumbnail of ${watched.id} failed: ${errorCode(thrown)}`);
        }
        if (cancellable.is_cancelled()) return;
        this.#decoding = null;
        this.#decoded.set(watched.picture, thumbnail);
        if (thumbnail !== null) {
            for (const other of this.#rows.values()) {
                if (other.picture === watched.picture) this.#fill(other, thumbnail);
            }
        }
        this.#schedule();
    }

    #fill({ bin }: Watched, { content, width, height }: Thumbnail): void {
        const image = new Clutter.Actor({
            name: 'kompas-row-image',
            content,
            width,
            height,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const icon = bin.get_child();
        bin.set_child(image);
        icon?.destroy();
    }
}
