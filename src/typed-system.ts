import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import type Soup from 'gi://Soup?version=3.0';

import { showItems } from './file-manager.js';
import type { PathKind } from './lib/program-types.js';
import type { HostRules } from './lib/typed.js';
import { openAddress } from './open-address.js';

/** A path that exists. */
export interface PathFacts extends PathKind {
    readonly uri: string;
    /** The icon of the file's type. */
    readonly icon: Gio.Icon;
}

function queryInfo(file: Gio.File, cancellable: Gio.Cancellable): Promise<Gio.FileInfo | null> {
    return new Promise((resolve) => {
        file.query_info_async(
            'standard::type,standard::content-type',
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (_file, result) => {
                try {
                    resolve(file.query_info_finish(result));
                } catch {
                    // A path that does not exist, or that can't be read, gives no row.
                    resolve(null);
                }
            },
        );
    });
}

/**
 * The GLib and libsoup calls behind a typed address or path (docs/architecture.md section
 * 10.16), apart from `TypedSource` so a shell check can replace each of them.
 */
export class TypedSystem implements HostRules {
    readonly home = GLib.get_home_dir();
    #soup: typeof Soup | null = null;

    // NOTE: docs/architecture.md section 10.16: a static import of a library that is not
    // installed stops the whole extension from loading. The shell loads this version itself
    // (js/misc/dependencies.js, tag 51.2).
    async load(): Promise<void> {
        this.#soup = (await import('gi://Soup?version=3.0')).default;
    }

    // NOTE: soup_tld_get_base_domain (libsoup/soup-tld.c, libsoup 3.8.2) accepts an ending only
    // when the public suffix list holds it, and throws for a host that is a suffix itself, such
    // as gov.uk.
    hasDomain(host: string): boolean {
        if (this.#soup === null) return false;
        if (this.#soup.tld_domain_is_public_suffix(host)) return /\../.test(host);
        try {
            this.#soup.tld_get_base_domain(host);
            return true;
        } catch {
            // It throws for a host without such a domain.
            return false;
        }
    }

    toAscii(host: string): string | null {
        return GLib.hostname_to_ascii(host);
    }

    /** What `path` is, or null when it does not exist. It never blocks the shell. */
    async check(path: string, cancellable: Gio.Cancellable): Promise<PathFacts | null> {
        const file = Gio.File.new_for_path(path);
        const info = await queryInfo(file, cancellable);
        if (info === null) return null;
        const folder = info.get_file_type() === Gio.FileType.DIRECTORY;
        const contentType = info.get_content_type();
        return {
            uri: file.get_uri(),
            folder,
            contentType,
            hasDefaultApp:
                contentType !== null &&
                Gio.AppInfo.get_default_for_type(contentType, false) !== null,
            icon: Gio.content_type_get_icon(contentType ?? 'application/octet-stream'),
        };
    }

    /** Opens an address or a file's URI; `failed` runs when no app takes it. */
    open(uri: string, cancellable: Gio.Cancellable, failed: () => void): void {
        openAddress(uri, cancellable, 'typed address', failed);
    }

    async showInFiles(uri: string, cancellable: Gio.Cancellable): Promise<void> {
        await showItems(uri, cancellable);
    }

    parentOf(uri: string): string | null {
        return Gio.File.new_for_uri(uri).get_parent()?.get_uri() ?? null;
    }
}
