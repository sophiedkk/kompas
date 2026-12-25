import type GdkPixbuf from 'gi://GdkPixbuf';
import type Gio from 'gi://Gio';
import GnomeDesktop from 'gi://GnomeDesktop?version=4.0';
import St from 'gi://St';

import { coded, errorCode } from './error-code.js';
import { warn } from './lib/log.js';

// NOTE: docs/architecture.md section 5.13: a thumbnailer cannot be stopped, so at most two run
// at once. Our own design.
const MAX_RUNNING = 2;

/** A file to thumbnail: its URI as GIO writes it, its content type and its time in seconds. */
export interface ThumbnailSource {
    readonly uri: string;
    readonly type: string;
    readonly mtime: number;
}

interface Waiter {
    readonly cancellable: Gio.Cancellable;
    readonly start: (may: boolean) => void;
}

type Factory = GnomeDesktop.DesktopThumbnailFactory;

// NOTE: gnome_desktop_thumbnail_factory_generate_thumbnail_async in gnome-desktop-thumbnail.c
// (gnome-desktop 51.0) runs the thumbnailer in a thread, and a cancellable does not end it.
function generate(
    factory: Factory,
    { uri, type }: ThumbnailSource,
    cancellable: Gio.Cancellable,
): Promise<GdkPixbuf.Pixbuf> {
    return new Promise((resolve, reject) => {
        factory.generate_thumbnail_async(uri, type, cancellable, (_source, result) => {
            try {
                resolve(factory.generate_thumbnail_finish(result));
            } catch (error: unknown) {
                reject(coded(error));
            }
        });
    });
}

function save(
    factory: Factory,
    pixbuf: GdkPixbuf.Pixbuf,
    { uri, mtime }: ThumbnailSource,
    cancellable: Gio.Cancellable,
): Promise<void> {
    return new Promise((resolve, reject) => {
        factory.save_thumbnail_async(pixbuf, uri, mtime, cancellable, (_source, result) => {
            try {
                factory.save_thumbnail_finish(result);
                resolve();
            } catch (error: unknown) {
                reject(coded(error));
            }
        });
    });
}

function saveFailure(
    factory: Factory,
    { uri, mtime }: ThumbnailSource,
    cancellable: Gio.Cancellable,
): Promise<void> {
    return new Promise((resolve, reject) => {
        factory.create_failed_thumbnail_async(uri, mtime, cancellable, (_source, result) => {
            try {
                factory.create_failed_thumbnail_finish(result);
                resolve();
            } catch (error: unknown) {
                reject(coded(error));
            }
        });
    });
}

/**
 * Makes thumbnails with GNOME's thumbnailers and stores them in the shared cache, as Files
 * does (src/nautilus-thumbnails.c, Nautilus 51.2).
 */
export class Thumbnailer {
    #factory: Factory | null = null;
    #running = 0;
    #waiting: Waiter[] = [];

    /**
     * A thumbnail of `source`, or null when the system cannot make one or `cancellable` ended
     * the wish for it. A thumbnailer that fails is recorded in the cache and throws.
     */
    async generate(
        source: ThumbnailSource,
        cancellable: Gio.Cancellable,
    ): Promise<GdkPixbuf.Pixbuf | null> {
        const factory = this.#open();
        if (!factory.can_thumbnail(source.uri, source.type, source.mtime)) return null;
        if (!(await this.#takePlace(cancellable))) return null;
        let pixbuf: GdkPixbuf.Pixbuf;
        try {
            if (cancellable.is_cancelled()) return null;
            pixbuf = await generate(factory, source, cancellable);
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled()) return null;
            await this.#recordFailure(source, cancellable);
            throw thrown;
        } finally {
            this.#leavePlace();
        }
        return cancellable.is_cancelled() ? null : pixbuf;
    }

    /** Stores a thumbnail from `generate` in the shared cache. */
    async save(
        pixbuf: GdkPixbuf.Pixbuf,
        source: ThumbnailSource,
        cancellable: Gio.Cancellable,
    ): Promise<void> {
        if (this.#factory === null || cancellable.is_cancelled()) return;
        await save(this.#factory, pixbuf, source, cancellable);
    }

    /** Lets go of the factory and ends every wait without a start. */
    destroy(): void {
        this.#factory = null;
        const waiting = this.#waiting;
        this.#waiting = [];
        for (const waiter of waiting) waiter.start(false);
    }

    // Made at the first file that needs it: it reads the thumbnailer files and watches them.
    #open(): Factory {
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        this.#factory ??= GnomeDesktop.DesktopThumbnailFactory.new(
            scale > 1
                ? GnomeDesktop.DesktopThumbnailSize.XLARGE
                : GnomeDesktop.DesktopThumbnailSize.LARGE,
        );
        return this.#factory;
    }

    async #recordFailure(source: ThumbnailSource, cancellable: Gio.Cancellable): Promise<void> {
        if (this.#factory === null) return;
        try {
            await saveFailure(this.#factory, source, cancellable);
        } catch (thrown: unknown) {
            if (!cancellable.is_cancelled())
                warn(`recording a failed thumbnail failed: ${errorCode(thrown)}`);
        }
    }

    // False when the wish for a place ended before one was free.
    #takePlace(cancellable: Gio.Cancellable): Promise<boolean> {
        this.#dropCancelled();
        if (this.#running < MAX_RUNNING) {
            this.#running++;
            return Promise.resolve(true);
        }
        return new Promise((start) => {
            this.#waiting.push({ cancellable, start });
        });
    }

    #leavePlace(): void {
        this.#running--;
        this.#dropCancelled();
        const next = this.#waiting.shift();
        if (next === undefined) return;
        this.#running++;
        next.start(true);
    }

    #dropCancelled(): void {
        this.#waiting = this.#waiting.filter((waiter) => {
            if (!waiter.cancellable.is_cancelled()) return true;
            waiter.start(false);
            return false;
        });
    }
}
