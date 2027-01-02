import type GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import type GnomeDesktop from 'gi://GnomeDesktop?version=4.0';
import St from 'gi://St';

import { coded, errorCode } from './error-code.js';
import { warn } from './lib/log.js';
import { mayStillBeWritten } from './lib/preview.js';

// NOTE: docs/architecture.md section 5.13: a thumbnailer cannot be stopped, so at most two run
// at once. Our own design.
const MAX_RUNNING = 2;

/** A file to thumbnail: its URI as GIO writes it, its content type and its time in seconds. */
export interface ThumbnailSource {
    readonly uri: string;
    readonly type: string;
    readonly mtime: number;
}

/** A thumbnail from `generate`, and the way to store it in the shared cache. */
export interface Made {
    readonly pixbuf: GdkPixbuf.Pixbuf;
    /** Stores nothing for a file that may still be written, or after destroy(). */
    save(cancellable: Gio.Cancellable): Promise<void>;
}

// A thumbnail on its way, waiting or running, and the cancellables of those who asked for it.
interface Run {
    readonly askers: Gio.Cancellable[];
    made: Promise<Made | null>;
}

interface Waiter {
    readonly key: string;
    readonly askers: readonly Gio.Cancellable[];
    readonly start: (may: boolean) => void;
}

type Library = typeof GnomeDesktop;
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

function wanted(askers: readonly Gio.Cancellable[]): boolean {
    return askers.some((asker) => !asker.is_cancelled());
}

/**
 * Makes thumbnails with GNOME's thumbnailers and stores them in the shared cache, as Files
 * does (src/nautilus-thumbnails.c, Nautilus 51.2).
 */
export class Thumbnailer {
    #library: Library | null = null;
    #factory: Factory | null = null;
    #size: GnomeDesktop.DesktopThumbnailSize | null = null;
    // Ends with destroy(). A run serves every asker, so none of theirs reaches the factory.
    readonly #ended = new Gio.Cancellable();
    readonly #runs = new Map<string, Run>();
    #running = 0;
    #waiting: Waiter[] = [];

    /**
     * A thumbnail of `source`, or null when the system cannot make one or `cancellable` ended
     * the wish for it. A thumbnailer that fails throws, and is recorded in the cache unless the
     * file may still be written. A file asked for while its thumbnail is on its way joins it.
     */
    async generate(source: ThumbnailSource, cancellable: Gio.Cancellable): Promise<Made | null> {
        // NOTE: docs/architecture.md section 4.7: loaded at the first file that needs it.
        this.#library ??= (await import('gi://GnomeDesktop?version=4.0')).default;
        if (cancellable.is_cancelled() || this.#ended.is_cancelled()) return null;
        const key = `${String(source.mtime)} ${source.uri}`;
        let run = this.#runs.get(key);
        if (run === undefined) {
            const factory = this.#open(this.#library);
            if (!factory.can_thumbnail(source.uri, source.type, source.mtime)) return null;
            const askers = [cancellable];
            run = { askers, made: this.#make(factory, source, key, askers) };
            this.#runs.set(key, run);
        } else {
            run.askers.push(cancellable);
        }
        try {
            const made = await run.made;
            return cancellable.is_cancelled() ? null : made;
        } catch (thrown: unknown) {
            if (cancellable.is_cancelled()) return null;
            throw thrown;
        }
    }

    /** Lets go of the factory, ends every wait without a start and drops what still runs. */
    destroy(): void {
        this.#ended.cancel();
        this.#factory = null;
        this.#runs.clear();
        const waiting = this.#waiting;
        this.#waiting = [];
        for (const waiter of waiting) waiter.start(false);
    }

    // Made at the first file that needs it, and again when the wanted size changed: it reads
    // the thumbnailer files and watches them.
    #open({ DesktopThumbnailFactory, DesktopThumbnailSize }: Library): Factory {
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const size = scale > 1 ? DesktopThumbnailSize.XLARGE : DesktopThumbnailSize.LARGE;
        if (this.#factory === null || this.#size !== size) {
            this.#factory = DesktopThumbnailFactory.new(size);
            this.#size = size;
        }
        return this.#factory;
    }

    // One run from its wait for a place to its end. `askers` grows while others join.
    async #make(
        factory: Factory,
        source: ThumbnailSource,
        key: string,
        askers: readonly Gio.Cancellable[],
    ): Promise<Made | null> {
        if (!(await this.#takePlace(key, askers))) return null;
        let young = false;
        try {
            if (!wanted(askers) || this.#ended.is_cancelled()) return null;
            // Asked before the thumbnailer reads the file, which may take long.
            young = mayStillBeWritten(source.mtime, Math.floor(GLib.get_real_time() / 1_000_000));
            const pixbuf = await generate(factory, source, this.#ended);
            return {
                pixbuf,
                save: async (cancellable) => {
                    if (young || this.#ended.is_cancelled() || cancellable.is_cancelled()) return;
                    await save(factory, pixbuf, source, cancellable);
                },
            };
        } catch (thrown: unknown) {
            if (!wanted(askers) || this.#ended.is_cancelled()) return null;
            if (!young) await this.#recordFailure(factory, source);
            throw thrown;
        } finally {
            // In the same turn as the end, so no later asker joins a run that is over.
            this.#runs.delete(key);
            this.#leavePlace();
        }
    }

    async #recordFailure(factory: Factory, source: ThumbnailSource): Promise<void> {
        try {
            await saveFailure(factory, source, this.#ended);
        } catch (thrown: unknown) {
            if (!this.#ended.is_cancelled())
                warn(`recording a failed thumbnail failed: ${errorCode(thrown)}`);
        }
    }

    // False when every wish for a place ended before one was free.
    #takePlace(key: string, askers: readonly Gio.Cancellable[]): Promise<boolean> {
        this.#dropCancelled();
        if (this.#running < MAX_RUNNING) {
            this.#running++;
            return Promise.resolve(true);
        }
        return new Promise((start) => {
            this.#waiting.push({ key, askers, start });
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
            if (wanted(waiter.askers)) return true;
            this.#runs.delete(waiter.key);
            waiter.start(false);
            return false;
        });
    }
}
