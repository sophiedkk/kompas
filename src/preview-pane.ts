import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import { gettext as _, ngettext } from 'resource:///org/gnome/shell/extensions/extension.js';

import { errorCode } from './error-code.js';
import { contained, loggableId } from './lib/contain.js';
import { displayName } from './lib/display-name.js';
import { error, warn } from './lib/log.js';
import { shownTitles } from './lib/preview-content.js';
import { detailsText, previewFileUri } from './lib/preview.js';
import { showContent } from './preview-content.js';
import { decodePicture, readFileDetails } from './preview-file.js';
import { PreviewView } from './preview-view.js';
import type { Picture, ResultItem } from './result.js';
import { SignalTracker } from './signal-tracker.js';
import { appWindowTitles } from './sources/windows.js';
import { Thumbnailer } from './thumbnailer.js';

// NOTE: docs/architecture.md section 5.9: a file is read once the selection has rested this
// long. Our own design.
const REST_MS = 100;

// Line 2 of a result without a file; an app adds its window count, and its titles go below.
function appWindows(item: ResultItem): { lines: string[]; titles: string[] } {
    const lines = item.description === null ? [] : [displayName(item.description)];
    const titles =
        item.kind === 'app'
            ? contained('listing windows', () => appWindowTitles(item.id), [], error)
            : [];
    const count = titles.length;
    if (count > 0)
        lines.push(
            ngettext('%d open window', '%d open windows', count).replace('%d', String(count)),
        );
    return { lines, titles: shownTitles(titles) };
}

// A file or a copied image can show a picture or a text.
function showsMoreThanAnIcon(item: ResultItem, uri: string | null): boolean {
    return uri !== null || item.picture !== undefined;
}

/** The pane beside the result list: its wait and its reads. */
export class PreviewPane {
    readonly #content: St.BoxLayout;
    readonly #scroll: St.ScrollView;
    readonly #view = new PreviewView();
    readonly #thumbnailer = new Thumbnailer();
    readonly #signals = new SignalTracker();
    // Opened with F9. The actor also hides while there is nothing to show.
    #open = false;
    // The result shown, so a result with the same id is not read again.
    #shownId: string | null = null;
    #wait = 0;
    #read: Gio.Cancellable | null = null;
    #described: St.Widget | null = null;

    /** `content` holds `scroll` and, from now on, the pane beside it. */
    constructor(content: St.BoxLayout, scroll: St.ScrollView) {
        this.#content = content;
        this.#scroll = scroll;
        content.add_child(this.#view.actor);
    }

    get isOpen(): boolean {
        return this.#open;
    }

    /** Opens or closes the pane; the caller then calls `follow`. */
    toggle(): void {
        if (this.isOpen) this.close();
        else {
            this.#open = true;
            this.applyContrast();
        }
    }

    /** Hides the pane, empties it and drops its wait and its reads. */
    close(): void {
        this.#open = false;
        this.#view.actor.hide();
        this.#clear();
        this.#describe(null);
    }

    /** Closes the pane for good and lets go of the thumbnailer. */
    destroy(): void {
        this.close();
        this.#thumbnailer.destroy();
    }

    applyContrast(): void {
        this.#view.applyContrast();
    }

    /** Keeps the pane within `room` pixels of height. */
    fit(room: number, emPx: number, scale: number): void {
        this.#view.fit(room, emPx, scale);
    }

    /**
     * Shows `item`, the result of the selected row `row`, or nothing without one, and lays
     * out the list's side of the popup around the pane. While `searching`, a pane that shows
     * keeps its room without a result.
     */
    follow(item: ResultItem | null, row: St.Widget | null, searching: boolean): void {
        const listed = this.#scroll.visible;
        // NOTE: docs/architecture.md section 5.9: the pane would repeat the web search row or a
        // typed address or path, so those count as nothing to show.
        const shown = item?.kind === 'web' || item?.kind === 'typed' ? null : item;
        // NOTE: docs/architecture.md section 5.9: with nothing to show, the pane takes no room
        // once the search settled. It keeps it until then, so typing does not flicker.
        if (this.#open && shown !== null) this.#view.actor.show();
        else if (!searching) this.#view.actor.hide();
        this.#content.visible = listed || this.#view.actor.visible;
        // Without a list the pane keeps its place at the end.
        this.#view.actor.x_expand = !listed;
        if (!this.#open) return;
        this.#describe(shown === null ? null : row);
        if (shown === null) this.#clear();
        else this.#show(shown);
    }

    #clear(): void {
        this.#drop();
        this.#shownId = null;
        this.#view.clearVisual();
        this.#view.name = '';
        this.#view.details = '';
        this.#view.contents = [];
    }

    // A file keeps what was read and an app its windows. Any other result costs no read, so its
    // text follows: rows such as the web search keep their id while their name changes. A copied
    // image keeps its picture, while the time on its line 2 follows.
    #show(item: ResultItem): void {
        const uri = previewFileUri(item.id);
        const same = item.id === this.#shownId;
        if (same && (uri !== null || item.kind === 'app')) return;
        if (!same) this.#drop();
        this.#view.setTall(showsMoreThanAnIcon(item, uri));
        const decoded = same && item.picture !== undefined;
        if (!decoded || !this.#view.hasImage) this.#view.showIcon(item.gicon);
        this.#shownId = item.id;
        this.#view.name = displayName(item.name);
        this.#view.wrapDetails(item.previewText !== undefined);
        const { lines, titles } = uri === null ? appWindows(item) : { lines: [], titles: [] };
        this.#view.details = item.previewText ?? lines.join('\n');
        this.#view.contents = titles;
        if (uri !== null) {
            this.#waitThen((cancellable) => this.#readAndShow(item.id, uri, cancellable), item.id);
        } else if (!decoded) this.#waitForPicture(item);
    }

    #waitForPicture({ id, picture }: ResultItem): void {
        if (picture === undefined) return;
        this.#waitThen((cancellable) => this.#decodeAndShow(id, picture, cancellable), id);
    }

    #drop(): void {
        if (this.#wait !== 0) GLib.source_remove(this.#wait);
        this.#wait = 0;
        this.#read?.cancel();
        this.#read = null;
    }

    #waitThen(read: (cancellable: Gio.Cancellable) => Promise<void>, id: string): void {
        this.#wait = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REST_MS, () => {
            this.#wait = 0;
            contained(
                'reading a preview',
                () => {
                    this.#start(read, id);
                },
                undefined,
                error,
            );
            return GLib.SOURCE_REMOVE;
        });
    }

    #start(read: (cancellable: Gio.Cancellable) => Promise<void>, id: string): void {
        const cancellable = new Gio.Cancellable();
        this.#read = cancellable;
        read(cancellable).catch((thrown: unknown) => {
            if (!cancellable.is_cancelled())
                error(`preview of ${loggableId(id)} failed: ${errorCode(thrown)}`);
        });
    }

    // NOTE: docs/architecture.md section 10.12: the pane decodes its larger picture itself.
    async #decodeAndShow(
        id: string,
        picture: Picture,
        cancellable: Gio.Cancellable,
    ): Promise<void> {
        try {
            const thumbnail = await decodePicture(picture, this.#view.pictureBox, cancellable);
            if (!cancellable.is_cancelled()) this.#view.showImage(thumbnail);
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled()) return;
            warn(`preview of ${loggableId(id)}: the thumbnail failed: ${errorCode(thrown)}`);
        }
    }

    async #readAndShow(id: string, uri: string, cancellable: Gio.Cancellable): Promise<void> {
        const logId = loggableId(id);
        let file;
        try {
            file = await readFileDetails(uri, cancellable);
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled()) return;
            warn(`preview of ${logId}: reading the file failed: ${errorCode(thrown)}`);
            this.#view.details = _('File not available');
            return;
        }
        if (cancellable.is_cancelled()) return;
        this.#view.details = detailsText(file);
        const read = { view: this.#view, thumbnailer: this.#thumbnailer, cancellable, logId };
        await showContent(read, file);
    }

    // The relation goes when the selection moves or the pane closes.
    #describe(row: St.Widget | null): void {
        if (row === this.#described) return;
        if (this.#described !== null) {
            this.#described.disconnectObject(this.#signals);
            this.#view.describe(this.#described, false);
        }
        this.#described = row;
        if (row === null) return;
        this.#view.describe(row, true);
        // A destroyed row takes its relation with it.
        this.#signals.connectToOwned(row, 'destroy', () => {
            this.#described = null;
        });
    }
}
