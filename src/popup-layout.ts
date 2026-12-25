import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { boxWidthEm, isNarrow } from './lib/preview.js';
import type { PopupSize } from './lib/size.js';
import { type PopupFrame, setBoxWidth } from './popup-frame.js';
import type { PreviewPane } from './preview-pane.js';
import { descriptionLabels, descriptionOpacity } from './rows.js';

// stylesheet.css bolds the result names under this class.
const HIGH_CONTRAST_CLASS = 'kompas-high-contrast';

/** Where the popup sits, how wide it is and how high contrast changes it. */
export class PopupLayout {
    readonly #frame: PopupFrame;
    readonly #preview: PreviewPane;
    readonly #readSize: () => PopupSize;
    readonly #narrowChanged: (narrow: boolean) => void;
    // The popup's size as read on this opening (section 9.1).
    #size: PopupSize | null = null;

    /** `narrowChanged` runs on each sizing with whether the list is narrow (section 5.10). */
    constructor(
        frame: PopupFrame,
        preview: PreviewPane,
        readSize: () => PopupSize,
        narrowChanged: (narrow: boolean) => void,
    ) {
        this.#frame = frame;
        this.#preview = preview;
        this.#readSize = readSize;
        this.#narrowChanged = narrowChanged;
    }

    /** Reads the size settings, sizes the popup and puts it on the primary monitor. */
    open(): void {
        this.#size = this.#readSize();
        this.resize();
        this.place();
    }

    /** Applies the width, which the preview pane adds to, and the list's height. */
    resize(): void {
        const size = this.#size;
        const monitor = Main.layoutManager.primaryMonitor;
        if (size === null || monitor === null) return;
        const width = boxWidthEm(size.widthEm, this.#preview.isOpen);
        const { contentPx, emPx } = setBoxWidth(this.#frame.box, width, monitor.width);
        this.#frame.scroll.set_style(size.list);
        this.#narrowChanged(isNarrow(contentPx, emPx, this.#preview.isOpen));
    }

    place(): void {
        const monitor = Main.layoutManager.primaryMonitor;
        if (monitor === null) return;
        const { root, box } = this.#frame;
        root.set_position(monitor.x, monitor.y);
        root.set_size(monitor.width, monitor.height);
        // NOTE: docs/architecture.md section 5.3: the entry's top edge sits at one sixth
        // of the monitor height and results grow downward. Our own design. A fixed
        // position, because St resets margins from the theme.
        box.set_position(0, Math.floor(monitor.height / 6));
    }

    applyContrast(): void {
        const { box, list, noResults } = this.#frame;
        if (St.Settings.get().high_contrast) box.add_style_class_name(HIGH_CONTRAST_CLASS);
        else box.remove_style_class_name(HIGH_CONTRAST_CLASS);
        const opacity = descriptionOpacity();
        for (const label of descriptionLabels(list)) label.opacity = opacity;
        noResults.opacity = opacity;
        this.#preview.applyContrast();
    }
}
