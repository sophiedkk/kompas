import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import type { Size } from './lib/preview.js';
import type { Thumbnail } from './preview-file.js';
import { descriptionOpacity } from './rows.js';

// The heights of the visual and the size of its icon in stylesheet.css, and the share of a
// low pane the visual may take.
const VISUAL_EM = 13;
const SHORT_EM = 7;
const ICON_EM = 6;
const VISUAL_SHARE = 0.45;

function label(name: string): St.Label {
    return new St.Label({ name, style_class: name, x_expand: true });
}

/** The actors of the preview pane and what they show (docs/architecture.md section 5.9). */
export class PreviewView {
    readonly actor: St.BoxLayout;
    readonly #visual: St.Widget;
    readonly #icon: St.Icon;
    readonly #text: St.Label;
    readonly #name: St.Label;
    readonly #details: St.Label;
    readonly #contents: St.Label;
    #image: Clutter.Actor | null = null;
    // The most pixels the visual may take, and an em, as the last sizing found them.
    #low: { readonly limit: number; readonly emPx: number; readonly scale: number } | null = null;

    constructor() {
        this.actor = new St.BoxLayout({
            name: 'kompas-preview',
            style_class: 'kompas-preview',
            orientation: Clutter.Orientation.VERTICAL,
            y_align: Clutter.ActorAlign.START,
            x_align: Clutter.ActorAlign.END,
            visible: false,
            // On a low monitor the lines that don't fit are cut off.
            clip_to_allocation: true,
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
        // A label shows each line of its text on a line of its own, cut off at the edge.
        this.#text = label('kompas-preview-text');
        this.#text.set({ y_expand: true, y_align: Clutter.ActorAlign.START, visible: false });
        this.#text.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this.#name = label('kompas-preview-name');
        this.#name.clutter_text.line_wrap = true;
        this.#name.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this.#name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        // Each line is a paragraph of its own, so a long folder is cut in the middle.
        this.#details = label('kompas-preview-details');
        this.#details.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
        this.#contents = label('kompas-preview-contents');
        this.#contents.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this.#contents.hide();
        this.#visual.add_child(this.#icon);
        this.#visual.add_child(this.#text);
        this.actor.add_child(this.#visual);
        this.actor.add_child(this.#name);
        this.actor.add_child(this.#details);
        this.actor.add_child(this.#contents);
    }

    /** Shows the icon in place of any picture or text, or nothing for a hidden pane side. */
    showIcon(gicon: St.Icon['gicon']): void {
        this.clearVisual();
        this.#icon.gicon = gicon;
        this.#icon.show();
    }

    // NOTE: docs/architecture.md section 5.9: the stylesheet's height is the visual's minimum
    // too, which max-height leaves alone, so a low pane sets the height itself. A thumbnail
    // is decoded to fit the height it gets.
    /** Keeps the pane within `room` pixels of height, with an em of `emPx` pixels. */
    fit(room: number, emPx: number, scale: number): void {
        this.actor.set_style(`max-height: ${String(room / scale)}px;`);
        this.#low = { limit: Math.floor(room * VISUAL_SHARE), emPx, scale };
        this.#sizeVisual();
    }

    /** Gives the visual the height of a picture or a text, or of an icon alone. */
    setTall(tall: boolean): void {
        if (tall) this.#visual.remove_style_class_name('kompas-preview-short');
        else this.#visual.add_style_class_name('kompas-preview-short');
        this.#sizeVisual();
    }

    #sizeVisual(): void {
        const low = this.#low;
        if (low === null) return;
        const { limit, emPx, scale } = low;
        const short = this.#visual.has_style_class_name('kompas-preview-short');
        const px = (pixels: number): string => `${String(pixels / scale)}px`;
        const tooTall = limit < (short ? SHORT_EM : VISUAL_EM) * emPx;
        this.#visual.set_style(
            tooTall ? `height: ${px(limit)}; -kompas-thumbnail-height: ${px(limit)};` : null,
        );
        this.#icon.set_style(limit < ICON_EM * emPx ? `icon-size: ${px(limit)};` : null);
    }

    set name(text: string) {
        this.#name.text = text;
    }

    set details(text: string) {
        this.#details.text = text;
    }

    // NOTE: docs/architecture.md section 10.9: a text's lines wrap, and the style's max-height
    // ends them with an ellipsis; other details keep a line each, cut in the middle.
    wrapDetails(wrap: boolean): void {
        const text = this.#details.clutter_text;
        text.line_wrap = wrap;
        text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        text.ellipsize = wrap ? Pango.EllipsizeMode.END : Pango.EllipsizeMode.MIDDLE;
        // The text is a block in the middle, its lines from the start side.
        this.#details.x_align = wrap ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.FILL;
        if (wrap) this.#details.add_style_class_name('kompas-preview-snippet');
        else this.#details.remove_style_class_name('kompas-preview-snippet');
    }

    /** The lines below the details, such as a folder's names; none hides the label. */
    set contents(lines: readonly string[]) {
        this.#contents.text = lines.join('\n');
        this.#contents.visible = lines.length > 0;
    }

    /** The room a picture has, from the stylesheet. */
    get pictureBox(): Size {
        const theme = this.#visual.get_theme_node();
        return {
            width: theme.get_length('-kompas-thumbnail-width'),
            height: theme.get_length('-kompas-thumbnail-height'),
        };
    }

    get hasImage(): boolean {
        return this.#image !== null;
    }

    showImage({ content, width, height }: Thumbnail): void {
        this.clearVisual();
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
        this.#visual.add_child(this.#image);
    }

    showText(text: string): void {
        this.clearVisual();
        this.#text.text = text;
        this.#text.show();
        // A label clips what passes its place, so only whole lines that fit are kept.
        const [, height] = this.#text.get_preferred_height(-1);
        const room = this.pictureBox.height;
        if (height <= room) return;
        const lines = text.split('\n');
        this.#text.text = lines.slice(0, Math.floor((lines.length * room) / height)).join('\n');
    }

    /** Removes the icon, the picture and the text. */
    clearVisual(): void {
        this.#image?.destroy();
        this.#image = null;
        this.#icon.hide();
        this.#text.hide();
        this.#text.text = '';
    }

    applyContrast(): void {
        this.#details.opacity = descriptionOpacity();
        this.#contents.opacity = descriptionOpacity();
    }

    // NOTE: docs/architecture.md sections 5.9 and 5.13: the selected row is DESCRIBED_BY the
    // details and the contents. A text file's lines are left out.
    describe(row: St.Widget, described: boolean): void {
        const accessible = row.get_accessible();
        for (const target of [this.#details, this.#contents]) {
            if (described)
                accessible.add_relationship(Atk.RelationType.DESCRIBED_BY, target.get_accessible());
            else
                accessible.remove_relationship(
                    Atk.RelationType.DESCRIBED_BY,
                    target.get_accessible(),
                );
        }
    }
}
