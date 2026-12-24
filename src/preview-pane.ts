import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { errorCode } from './error-code.js';
import { contained, loggableId } from './lib/contain.js';
import { displayName } from './lib/display-name.js';
import { error, warn } from './lib/log.js';
import { detailsText, previewFileUri, type Size } from './lib/preview.js';
import { decodePicture, readFileDetails, readThumbnail, type Thumbnail } from './preview-file.js';
import type { Picture, ResultItem } from './result.js';
import { descriptionOpacity } from './rows.js';
import { SignalTracker } from './signal-tracker.js';

// NOTE: docs/architecture.md section 5.9: a file is read once the selection has rested this
// long. Our own design.
const REST_MS = 100;

/** The pane beside the result list: its actors, its wait and its reads. */
export class PreviewPane {
    readonly #content: St.BoxLayout;
    readonly #scroll: St.ScrollView;
    readonly #actor: St.BoxLayout;
    readonly #visual: St.Widget;
    readonly #icon: St.Icon;
    readonly #name: St.Label;
    readonly #details: St.Label;
    readonly #signals = new SignalTracker();
    #image: Clutter.Actor | null = null;
    // The result shown, so a result with the same id is not read again.
    #shownId: string | null = null;
    #wait = 0;
    #read: Gio.Cancellable | null = null;
    #described: St.Widget | null = null;

    /** `content` holds `scroll` and, from now on, the pane beside it. */
    constructor(content: St.BoxLayout, scroll: St.ScrollView) {
        this.#content = content;
        this.#scroll = scroll;
        this.#actor = new St.BoxLayout({
            name: 'kompas-preview',
            style_class: 'kompas-preview',
            orientation: Clutter.Orientation.VERTICAL,
            y_align: Clutter.ActorAlign.START,
            x_align: Clutter.ActorAlign.END,
            visible: false,
        });
        this.#visual = new St.Widget({
            name: 'kompas-preview-visual',
            style_class: 'kompas-preview-visual',
            layout_manager: new Clutter.BinLayout(),
        });
        this.#icon = new St.Icon({
            name: 'kompas-preview-icon',
            style_class: 'kompas-preview-icon',
            fallback_icon_name: 'application-x-executable',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.#name = PreviewPane.#label('kompas-preview-name');
        this.#name.clutter_text.line_wrap = true;
        this.#name.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this.#name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        // Each line is a paragraph of its own, so a long folder is cut in the middle.
        this.#details = PreviewPane.#label('kompas-preview-details');
        this.#details.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
        this.#visual.add_child(this.#icon);
        this.#actor.add_child(this.#visual);
        this.#actor.add_child(this.#name);
        this.#actor.add_child(this.#details);
        content.add_child(this.#actor);
    }

    static #label(name: string): St.Label {
        return new St.Label({ name, style_class: name, x_expand: true });
    }

    get isOpen(): boolean {
        return this.#actor.visible;
    }

    /** Opens or closes the pane; the caller then calls `follow`. */
    toggle(): void {
        if (this.isOpen) this.close();
        else {
            this.#actor.show();
            this.applyContrast();
        }
    }

    /** Hides the pane, empties it and drops its wait and its reads. */
    close(): void {
        this.#actor.hide();
        this.#clear();
        this.#describe(null);
    }

    applyContrast(): void {
        this.#details.opacity = descriptionOpacity();
    }

    /**
     * Shows `item`, the result of the selected row `row`, or nothing without one, and lays
     * out the list's side of the popup around the pane.
     */
    follow(item: ResultItem | null, row: St.Widget | null): void {
        const listed = this.#scroll.visible;
        this.#content.visible = listed || this.isOpen;
        // Without a list the pane keeps its place at the end.
        this.#actor.x_expand = !listed;
        if (!this.isOpen) return;
        this.#describe(row);
        if (item === null) this.#clear();
        else this.#show(item);
    }

    #clear(): void {
        this.#drop();
        this.#shownId = null;
        this.#removeImage();
        this.#icon.hide();
        this.#name.text = '';
        this.#details.text = '';
    }

    // A result with a file keeps what was read; any other one costs no read, so its text
    // follows: rows such as the web search keep their id while their name changes. A copied
    // image keeps its picture, while the time on its line 2 follows.
    #show(item: ResultItem): void {
        const uri = previewFileUri(item.id);
        if (item.id === this.#shownId && uri !== null) return;
        if (item.id !== this.#shownId) {
            this.#drop();
            this.#removeImage();
        }
        const decoded = item.id === this.#shownId && item.picture !== undefined;
        this.#shownId = item.id;
        this.#icon.gicon = item.gicon;
        this.#icon.visible = !decoded || this.#image === null;
        this.#name.text = displayName(item.name);
        this.#wrapDetails(item.previewText !== undefined);
        this.#details.text =
            uri === null ? (item.previewText ?? displayName(item.description ?? '')) : '';
        if (uri !== null) {
            this.#waitThen((cancellable) => this.#readAndShow(item.id, uri, cancellable), item.id);
        }
        const { picture } = item;
        if (picture !== undefined && !decoded) {
            this.#waitThen(
                (cancellable) => this.#decodeAndShow(item.id, picture, cancellable),
                item.id,
            );
        }
    }

    // NOTE: docs/architecture.md section 10.9: a text's lines wrap, and the style's max-height
    // ends them with an ellipsis; other details keep a line each, cut in the middle.
    #wrapDetails(wrap: boolean): void {
        const text = this.#details.clutter_text;
        text.line_wrap = wrap;
        text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        text.ellipsize = wrap ? Pango.EllipsizeMode.END : Pango.EllipsizeMode.MIDDLE;
        // The text is a block in the middle, its lines from the start side.
        this.#details.x_align = wrap ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.FILL;
        if (wrap) this.#details.add_style_class_name('kompas-preview-text');
        else this.#details.remove_style_class_name('kompas-preview-text');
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

    #box(): Size {
        const theme = this.#visual.get_theme_node();
        return {
            width: theme.get_length('-kompas-thumbnail-width'),
            height: theme.get_length('-kompas-thumbnail-height'),
        };
    }

    // NOTE: docs/architecture.md section 10.12: the pane decodes its larger picture itself.
    async #decodeAndShow(
        id: string,
        picture: Picture,
        cancellable: Gio.Cancellable,
    ): Promise<void> {
        try {
            const thumbnail = await decodePicture(picture, this.#box(), cancellable);
            if (!cancellable.is_cancelled()) this.#showImage(thumbnail);
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled()) return;
            warn(`preview of ${loggableId(id)}: the thumbnail failed: ${errorCode(thrown)}`);
        }
    }

    async #readAndShow(id: string, uri: string, cancellable: Gio.Cancellable): Promise<void> {
        let read;
        try {
            read = await readFileDetails(uri, cancellable);
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled()) return;
            warn(`preview of ${loggableId(id)}: reading the file failed: ${errorCode(thrown)}`);
            this.#details.text = _('File not available');
            return;
        }
        if (cancellable.is_cancelled()) return;
        this.#details.text = detailsText(read);
        if (read.thumbnail === null) return;
        try {
            const thumbnail = await readThumbnail(read.thumbnail, this.#box(), cancellable);
            if (!cancellable.is_cancelled()) this.#showImage(thumbnail);
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled()) return;
            warn(`preview of ${loggableId(id)}: the thumbnail failed: ${errorCode(thrown)}`);
        }
    }

    #showImage({ content, width, height }: Thumbnail): void {
        this.#removeImage();
        this.#image = new Clutter.Actor({
            name: 'kompas-preview-image',
            content,
            width,
            height,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.#icon.hide();
        this.#visual.add_child(this.#image);
    }

    #removeImage(): void {
        this.#image?.destroy();
        this.#image = null;
    }

    // NOTE: docs/architecture.md section 5.9: the selected row is DESCRIBED_BY the details
    // while the pane is open, and the relation goes when the selection moves.
    #describe(row: St.Widget | null): void {
        if (row === this.#described) return;
        const target = this.#details.get_accessible();
        if (this.#described !== null) {
            this.#described.disconnectObject(this.#signals);
            const old = this.#described.get_accessible();
            old.remove_relationship(Atk.RelationType.DESCRIBED_BY, target);
        }
        this.#described = row;
        if (row === null) return;
        row.get_accessible().add_relationship(Atk.RelationType.DESCRIBED_BY, target);
        // A destroyed row takes its relation with it.
        this.#signals.connectToOwned(row, 'destroy', () => {
            this.#described = null;
        });
    }
}
