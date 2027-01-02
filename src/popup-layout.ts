import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { boxWidthEm, isNarrow, tilesThatFit } from './lib/preview.js';
import { keptMonitor } from './monitor.js';
import type { PopupSize } from './lib/size.js';
import { type PopupFrame, setBoxWidth } from './popup-frame.js';
import type { PreviewPane } from './preview-pane.js';
import { descriptionLabels, descriptionOpacity, markRowMatches } from './rows.js';

// stylesheet.css bolds the names of rows under this class.
const HIGH_CONTRAST_CLASS = 'kompas-high-contrast';
// stylesheet.css lightens the cards under this class.
const LIGHT_CLASS = 'kompas-light';

/** Where the popup sits, how wide it is and how the shell's style changes it. */
export class PopupLayout {
    readonly #frame: PopupFrame;
    readonly #preview: PreviewPane;
    readonly #readSize: () => PopupSize;
    readonly #resized: (narrow: boolean, tiles: number) => void;
    // The popup's size as read on this opening (section 9.1).
    #size: PopupSize | null = null;

    /**
     * `resized` runs on each sizing with whether the list is narrow (section 5.10) and how
     * many icons fit on a line (section 5.12).
     */
    constructor(
        frame: PopupFrame,
        preview: PreviewPane,
        readSize: () => PopupSize,
        resized: (narrow: boolean, tiles: number) => void,
    ) {
        this.#frame = frame;
        this.#preview = preview;
        this.#readSize = readSize;
        this.#resized = resized;
    }

    /** Reads the size settings, sizes the popup and puts it on the kept monitor. */
    open(): void {
        this.#size = this.#readSize();
        this.resize();
        this.place();
    }

    /** Applies the width, which the preview pane adds to, and the list's height. */
    resize(): void {
        const size = this.#size;
        const monitor = keptMonitor();
        if (size === null || monitor === null) return;
        const width = boxWidthEm(size.widthEm, this.#preview.isOpen);
        const { contentPx, emPx } = setBoxWidth(this.#frame.box, width, monitor.width);
        this.#frame.scroll.set_style(size.list);
        const open = this.#preview.isOpen;
        this.#resized(isNarrow(contentPx, emPx, open), tilesThatFit(contentPx, emPx, open));
    }

    place(): void {
        const monitor = keptMonitor();
        if (monitor === null) return;
        const { root, box } = this.#frame;
        root.set_position(monitor.x, monitor.y);
        root.set_size(monitor.width, monitor.height);
        // NOTE: docs/architecture.md section 5.3: the entry's top edge sits at one sixth
        // of the monitor height and results grow downward. Our own design. A fixed
        // position, because St resets margins from the theme.
        box.set_position(0, Math.floor(monitor.height / 6));
    }

    /** Follows high contrast and the light or dark style. */
    applyStyle(): void {
        const { box, list, noResults } = this.#frame;
        if (St.Settings.get().high_contrast) box.add_style_class_name(HIGH_CONTRAST_CLASS);
        else box.remove_style_class_name(HIGH_CONTRAST_CLASS);
        if (Main.getStyleVariant() === 'light') box.add_style_class_name(LIGHT_CLASS);
        else box.remove_style_class_name(LIGHT_CLASS);
        markRowMatches(list);
        const opacity = descriptionOpacity();
        for (const label of descriptionLabels(list)) label.opacity = opacity;
        noResults.opacity = opacity;
        this.#preview.applyContrast();
    }
}
