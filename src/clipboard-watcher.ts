import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import { isUnrecordedWrite } from './clipboard.js';
import { errorCode } from './error-code.js';
import {
    chooseType,
    type ClipboardHistory,
    holdsNul,
    IMAGE_LIMIT_BYTES,
    IMAGE_TYPE,
    isBlank,
    isSecret,
    pngSize,
    TEXT_LIMIT_BYTES,
} from './lib/clipboard-history.js';
import { warn } from './lib/log.js';
import { CLIPBOARD_SKIP_APPS_KEY } from './lib/settings.js';
import { SignalTracker } from './signal-tracker.js';

// NOTE: docs/architecture.md section 10.11 sets the limit of a read. No specification governs
// it: our own design.
const READ_LIMIT_MS = 5000;

interface Read {
    readonly cancellable: Gio.Cancellable;
    readonly timer: number;
}

// TODO(#26): @girs types these as non-null, but Mutter has no focus window while nothing has
// the focus (display.c, Mutter 51.2) and the tracker knows no app for some windows.
function focusWindow(): Meta.Window | null {
    return global.display.focus_window;
}

function appOf(window: Meta.Window): Shell.App | null {
    return Shell.WindowTracker.get_default().get_window_app(window);
}

function focusedAppId(): string | null {
    const window = focusWindow();
    return window === null ? null : (appOf(window)?.get_id() ?? null);
}

// NOTE: docs/architecture.md section 10.11: the decoder's fatal mode refuses bytes that are not
// UTF-8 (https://encoding.spec.whatwg.org/#dom-textdecoder-fatal).
function decodeUtf8(bytes: Uint8Array): string | null {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return null;
    }
}

/**
 * Records each copy to the clipboard in the history (docs/architecture.md section 10.11), until
 * `destroy()`. Its log lines never carry what was copied.
 */
export class ClipboardWatcher {
    readonly #history: ClipboardHistory<GLib.Bytes>;
    readonly #settings: Gio.Settings;
    readonly #selection = global.display.get_selection();
    readonly #tracker = new SignalTracker();
    #read: Read | null = null;
    // The idle source that ends the time in which a memory source is Mutter's copy, or null.
    #ownerLost: number | null = null;

    constructor(history: ClipboardHistory<GLib.Bytes>, settings: Gio.Settings) {
        this.#history = history;
        this.#settings = settings;
        this.#tracker.connect(
            this.#selection,
            'owner-changed',
            (_selection, type: number, source: Meta.SelectionSource | null) => {
                if (type !== (Meta.SelectionType.SELECTION_CLIPBOARD as number)) return;
                this.#onOwner(source);
            },
        );
    }

    /** True while a copy is being read. */
    get reading(): boolean {
        return this.#read !== null;
    }

    /** Cancels the read, whose result is ignored if it still comes. */
    cancelRead(): void {
        const read = this.#read;
        if (read === null) return;
        this.#read = null;
        GLib.source_remove(read.timer);
        read.cancellable.cancel();
    }

    destroy(): void {
        this.#tracker.disconnectAll();
        this.cancelRead();
        if (this.#ownerLost !== null) GLib.source_remove(this.#ownerLost);
        this.#ownerLost = null;
    }

    #onOwner(source: Meta.SelectionSource | null): void {
        if (source === null) {
            this.#noteOwnerLost();
            return;
        }
        // NOTE: docs/architecture.md section 10.11: owner_changed_cb (meta-clipboard-manager.c,
        // Mutter 51.2) sets its copy while the null owner is handled. It is no new copy.
        if (this.#ownerLost !== null && source instanceof Meta.SelectionSourceMemory) return;
        this.cancelRead();
        const types = this.#selection.get_mimetypes(Meta.SelectionType.SELECTION_CLIPBOARD);
        if (this.#skips(types)) return;
        const type = chooseType(types);
        if (type !== null) this.#start(type);
    }

    #noteOwnerLost(): void {
        this.#ownerLost ??= GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.#ownerLost = null;
            return GLib.SOURCE_REMOVE;
        });
    }

    #skips(types: readonly string[]): boolean {
        if (isUnrecordedWrite() || this.#history.paused || isSecret(types)) return true;
        const app = focusedAppId();
        return app !== null && this.#settings.get_strv(CLIPBOARD_SKIP_APPS_KEY).includes(app);
    }

    // NOTE: docs/architecture.md section 10.11: meta_selection_transfer_async
    // (src/core/meta-selection.c, Mutter 51.2) reads the owner of this moment, so it runs
    // inside the handler. It stops at the given size without an error.
    #start(type: string): void {
        const limit = type === IMAGE_TYPE ? IMAGE_LIMIT_BYTES : TEXT_LIMIT_BYTES;
        const cancellable = new Gio.Cancellable();
        const output = Gio.MemoryOutputStream.new_resizable();
        const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, READ_LIMIT_MS, () => {
            this.#read = null;
            cancellable.cancel();
            warn('clipboard: reading a copy timed out');
            return GLib.SOURCE_REMOVE;
        });
        this.#read = { cancellable, timer };
        this.#selection.transfer_async(
            Meta.SelectionType.SELECTION_CLIPBOARD,
            type,
            limit + 1,
            output,
            cancellable,
            (_selection, result) => {
                if (cancellable.is_cancelled()) return;
                this.#read = null;
                GLib.source_remove(timer);
                try {
                    this.#selection.transfer_finish(result);
                    output.close(null);
                    this.#keep(type, output.steal_as_bytes(), limit);
                } catch (thrown: unknown) {
                    warn(`clipboard: reading a copy failed: ${errorCode(thrown)}`);
                }
            },
        );
    }

    #keep(type: string, bytes: GLib.Bytes, limit: number): void {
        const size = bytes.get_size();
        if (size > limit) warn('clipboard: a copy was too large to keep');
        else if (size === 0) return;
        else if (type === IMAGE_TYPE) this.#keepImage(bytes);
        else this.#keepText(bytes);
    }

    #keepImage(png: GLib.Bytes): void {
        const size = pngSize(png.toArray());
        if (size === null) warn('clipboard: an image with an unusable PNG header was not kept');
        else this.#history.add({ kind: 'image', png, ...size }, png.get_size());
    }

    #keepText(bytes: GLib.Bytes): void {
        const text = decodeUtf8(bytes.toArray());
        if (text === null) warn('clipboard: a text that is not UTF-8 was not kept');
        else if (holdsNul(text)) warn('clipboard: a text with a NUL byte was not kept');
        else if (!isBlank(text)) this.#history.add({ kind: 'text', text }, bytes.get_size());
    }
}
