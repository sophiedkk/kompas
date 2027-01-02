// The invented data of the speed measurement (docs/architecture.md section 13.6). It is made
// in the throwaway session on each run; no name in it comes from the host.

import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';

export const SIZES = {
    typical: { apps: 200, snippets: 50 },
    large: { apps: 1000, snippets: 500 },
};
export const QUICK_LINKS = 100;
export const ALIASES = 100;
export const HISTORY_ENTRIES = 500;
export const CLIPS = 50;
const IMAGE_CLIPS = 10;
const LARGE_SNIPPETS = 3;

// The first of each list together name the target app. 40 words each, so 1,600 names.
const FIRST = (
    'Marigold Amber Basalt Cedar Damson Ember Fennel Garnet Hazel Indigo Juniper Kestrel Linden ' +
    'Maple Nettle Ochre Pewter Quince Russet Saffron Teasel Umber Verbena Willow Yarrow Zinnia ' +
    'Alder Bracken Clover Dune Elder Flint Gorse Heather Iris Jasper Lichen Moss Myrtle Mallow'
).split(' ');
const SECOND = (
    'Ledger Atlas Beacon Canvas Dial Easel Forge Gauge Harbour Index Journal Kiln Lantern ' +
    'Mosaic Notebook Orrery Palette Quarry Relay Sextant Tally Urn Vault Workshop Yardstick ' +
    'Almanac Barometer Compass Drafter Ferry Garden Hopper Inkwell Lathe Mill Meter Planner ' +
    'Mixer Monitor Map'
).split(' ');

export const TARGET_ID = 'kompas-measure-0.desktop';
export const TARGET_NAME = `${FIRST[0]} ${SECOND[0]}`;

export function appId(index) {
    return `kompas-measure-${index}.desktop`;
}

// 7919 is prime to 1,600, so no two indexes share a name, and index 0 is the target.
export function appName(index) {
    const pair = (index * 7919) % (FIRST.length * SECOND.length);
    return `${FIRST[Math.floor(pair / SECOND.length)]} ${SECOND[pair % SECOND.length]}`;
}

function word(list, index) {
    return list[index % list.length];
}

function icon(index) {
    const hue = (index * 47) % 360;
    const corner = 2 + (index % 14);
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">' +
        `<rect x="2" y="2" width="28" height="28" rx="${corner}" fill="hsl(${hue},60%,45%)"/>` +
        `<circle cx="16" cy="16" r="${4 + (index % 7)}" fill="hsl(${(hue + 180) % 360},60%,75%)"/></svg>`
    );
}

// Writes the apps' desktop files and icons into the throwaway data folder.
export function writeApps(count) {
    const applications = GLib.build_filenamev([GLib.get_user_data_dir(), 'applications']);
    const icons = GLib.build_filenamev([GLib.get_user_data_dir(), 'kompas-measure-icons']);
    GLib.mkdir_with_parents(applications, 0o700);
    GLib.mkdir_with_parents(icons, 0o700);
    for (let index = 0; index < count; index++) {
        const iconPath = GLib.build_filenamev([icons, `${index}.svg`]);
        GLib.file_set_contents(iconPath, icon(index));
        const keywords = [3, 11, 23].map((step) => word(SECOND, index + step).toLowerCase());
        const entry = [
            '[Desktop Entry]',
            'Type=Application',
            `Name=${appName(index)}`,
            `GenericName=${word(SECOND, index * 3 + 1)} viewer`,
            `Comment=Keeps an invented ${word(SECOND, index + 5).toLowerCase()} for ${word(FIRST, index + 9).toLowerCase()} days`,
            `Keywords=${keywords.join(';')};`,
            `Icon=${iconPath}`,
            'Exec=true',
        ];
        GLib.file_set_contents(GLib.build_filenamev([applications, appId(index)]), `${entry.join('\n')}\n`);
    }
}

function sentence(index) {
    return `${word(FIRST, index)} ${word(SECOND, index + 7)} notes the marigold ledger of ${word(FIRST, index + 13)} ${word(SECOND, index)}.`;
}

function longText(index, characters) {
    const lines = [];
    for (let length = 0, line = index; length < characters; line++) {
        lines.push(sentence(line));
        length += lines.at(-1).length + 1;
    }
    return lines.join('\n').slice(0, characters);
}

export function snippets(count) {
    return Array.from({ length: count }, (_, index) => [
        `kompas-measure-snippet-${index}`,
        `${word(FIRST, index)} ${word(SECOND, index * 7 + 2)} reply ${index}`,
        // The schema allows 64 KiB of text; the text is ASCII, so characters are bytes.
        index < LARGE_SNIPPETS ? longText(index, 64 * 1024) : longText(index, 40 + (index % 10) * 60),
    ]);
}

export function quickLinks() {
    return Array.from({ length: QUICK_LINKS }, (_, index) => [
        `${word(FIRST, index)} ${word(SECOND, index + 3)} search ${index}`,
        `k${index}`,
        `https://example.invalid/${index}?q=%s`,
    ]);
}

// No alias equals a measured query.
export function aliases(apps) {
    return Array.from({ length: ALIASES }, (_, index) => [`zz${word(FIRST, index).toLowerCase()}${index}`, appId((index * 7) % apps), appName((index * 7) % apps)]);
}

// One heavy pick puts the target first among the apps for each prefix of its name.
export function historyText(apps, now) {
    const entries = [{ prefix: TARGET_NAME.toLowerCase(), id: TARGET_ID, count: 1000, lastPick: now }];
    for (let k = 1; k < HISTORY_ENTRIES; k++) {
        const index = k % apps;
        entries.push({ prefix: appName(index).toLowerCase().slice(0, (k % 6) + 1), id: appId(index), count: 1 + (k % 5), lastPick: now - k * 3600000 });
    }
    return JSON.stringify({ version: 1, entries });
}

function image(index) {
    const [width, height] = [640 + index * 64, 400 + index * 32];
    const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, width, height);
    pixbuf.fill(((index * 2654435761) % 0xffffff) * 256 + 255);
    const [, bytes] = pixbuf.save_to_bufferv('png', [], []);
    return { content: { kind: 'image', png: new GLib.Bytes(bytes), width, height }, bytes: bytes.length };
}

// The history's `add` arguments: mostly texts, some of them long, and a few images.
export function clips() {
    return Array.from({ length: CLIPS }, (_, index) => {
        if (index % (CLIPS / IMAGE_CLIPS) === 0) return image(index / (CLIPS / IMAGE_CLIPS));
        const text = `${index} ${longText(index, index % 7 === 0 ? 200000 : 80 + (index % 9) * 300)}`;
        return { content: { kind: 'text', text }, bytes: text.length };
    });
}
