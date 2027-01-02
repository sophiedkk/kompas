import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { boxWidthEm, columns, isNarrow, tilesThatFit } from './lib/preview.js';
import { keptMonitor, keptMonitorIndex } from './monitor.js';
import { listRoom, passesRoom, type PopupSize } from './lib/size.js';
import { type PopupFrame, setBoxWidth } from './popup-frame.js';
import type { PreviewPane } from './preview-pane.js';
import { descriptionLabels, descriptionOpacity, markRowMatches } from './rows.js';

// stylesheet.css bolds the names of rows under this class.
const HIGH_CONTRAST_CLASS = 'kompas-high-contrast';
// stylesheet.css lightens the cards under this class.
const LIGHT_CLASS = 'kompas-light';

// The entry's top edge, below the top of the monitor (section 5.3).
function boxTop(monitorHeight: number): number {
    return Math.floor(monitorHeight / 6);
}

/** Where the popup sits, how wide it is and how the shell's style changes it. */
export class PopupLayout {
    readonly #frame: PopupFrame;
    readonly #preview: PreviewPane;
    readonly #readSize: () => PopupSize;
    readonly #resized: (narrow: boolean, tiles: number) => void;
    // The popup's size as read on this opening (section 9.1).
    #size: PopupSize | null = null;
    // The size of an em and the pane's width in em, as the last sizing found them.
    #emPx = 0;
    #paneEm = 0;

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
        const open = this.#preview.isOpen;
        const width = boxWidthEm(size.widthEm, open);
        const { contentPx, emPx } = setBoxWidth(this.#frame.box, width, monitor.width);
        const { listEm, paneEm } = columns(contentPx / emPx, open);
        this.#emPx = emPx;
        this.#paneEm = paneEm;
        this.fitHeight();
        this.#resized(isNarrow(listEm), tilesThatFit(listEm));
    }

    // NOTE: docs/architecture.md section 5.10: computed before the allocation, from the
    // heights the entry and the status line want, so the first frame fits already.
    /** Holds the list, and the pane beside it, to the room below the entry. */
    fitHeight(): void {
        const size = this.#size;
        const monitor = keptMonitor();
        if (size === null || monitor === null || this.#emPx === 0) return;
        const area = Main.layoutManager.getWorkAreaForMonitor(keptMonitorIndex());
        const emPx = this.#emPx;
        const room = listRoom({
            bottom: area.y + area.height,
            top: monitor.y + boxTop(monitor.height),
            around: this.#around(),
            emPx,
        });
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const { scroll } = this.#frame;
        scroll.set_style(
            passesRoom(size.rows, emPx, room)
                ? `max-height: ${String(room / scale)}px;`
                : size.list,
        );
        this.#preview.fit({ room, paneEm: this.#paneEm, emPx, scale });
    }

    // What the box holds besides the list: its insets, and each line above it with its gap.
    #around(): number {
        const { box, entry, noResults } = this.#frame;
        const node = box.get_theme_node();
        const insets = [St.Side.TOP, St.Side.BOTTOM].reduce(
            (sum, side) => sum + node.get_padding(side) + node.get_border_width(side),
            0,
        );
        const gap = node.get_length('spacing');
        const above = noResults.visible ? [entry.actor, noResults] : [entry.actor];
        return above.reduce((sum, line) => sum + line.get_preferred_height(-1)[1] + gap, insets);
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
        box.set_position(0, boxTop(monitor.height));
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
