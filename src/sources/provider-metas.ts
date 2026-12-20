import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import { iconDataFits, type RawMeta } from '../lib/providers.js';

export function readIds(reply: GLib.Variant): string[] {
    return reply.get_child_value(0).get_strv();
}

// TODO(#26): @girs types lookup_value as non-null, but it returns NULL for a missing key
// or a value of another type (glib/gvariant.c, GLib 2.90.2).
function lookupValue(dict: GLib.Variant, key: string, type: string | null): GLib.Variant | null {
    return dict.lookup_value(key, type === null ? null : new GLib.VariantType(type));
}

function stringKey(meta: GLib.Variant, key: string): string | null {
    const value = lookupValue(meta, key, 's');
    return value === null ? null : value.get_string()[0];
}

function iconFromString(name: string): Gio.Icon | null {
    try {
        return Gio.icon_new_for_string(name);
    } catch {
        return null;
    }
}

// Characters sends its glyph only this way (searchProvider.js, gnome-characters tag 51.0).
function iconFromData(value: GLib.Variant): Gio.Icon | null {
    const int = (index: number): number => value.get_child_value(index).get_int32();
    const bytes = value.get_child_value(6).get_data_as_bytes().toArray();
    const data = {
        width: int(0),
        height: int(1),
        rowStride: int(2),
        hasAlpha: value.get_child_value(3).get_boolean(),
        bitsPerSample: int(4),
        length: bytes.length,
    };
    if (!iconDataFits(data)) return null;
    const { width, height, rowStride, hasAlpha, bitsPerSample } = data;
    const rgb = GdkPixbuf.Colorspace.RGB;
    return Shell.util_create_pixbuf_from_data(
        bytes,
        rgb,
        hasAlpha,
        bitsPerSample,
        width,
        height,
        rowStride,
    );
}

// NOTE: createIcon in js/ui/remoteSearch.js (tag 51.2) reads `icon` (a serialized GIcon),
// then `gicon` (a GIcon string), then the deprecated `icon-data` (raw pixels). Without any
// of them, or with a malformed one, the row shows the provider's app icon.
function iconFromMeta(meta: GLib.Variant): Gio.Icon | null {
    const icon = lookupValue(meta, 'icon', null);
    if (icon !== null) return Gio.icon_deserialize(icon);
    const name = stringKey(meta, 'gicon');
    if (name !== null) return iconFromString(name);
    const data = lookupValue(meta, 'icon-data', '(iiibiiay)');
    return data === null ? null : iconFromData(data);
}

export interface IconMeta extends RawMeta {
    readonly icon: Gio.Icon | null;
}

export function readMetas(reply: GLib.Variant): IconMeta[] {
    const list = reply.get_child_value(0);
    const metas: IconMeta[] = [];
    for (let i = 0; i < list.n_children(); i++) {
        const meta = list.get_child_value(i);
        metas.push({
            id: stringKey(meta, 'id'),
            name: stringKey(meta, 'name'),
            description: stringKey(meta, 'description'),
            clipboardText: stringKey(meta, 'clipboardText'),
            icon: iconFromMeta(meta),
        });
    }
    return metas;
}
