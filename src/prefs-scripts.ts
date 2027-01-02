import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { coded, errorCode } from './error-code.js';
import { warn } from './lib/log.js';
import { approvalState, parseApprovals, type Refusal, withApproval } from './lib/scripts.js';
import { SCRIPTS_KEY } from './lib/settings.js';
import { shownName } from './lib/shown-text.js';
import { approvalDialog, type ScriptTexts } from './prefs-script-dialog.js';
import {
    type FoundScript,
    type InspectedFolder,
    inspectScripts,
    type LostScript,
    lostScripts,
} from './script-files.js';

// The Scripts group (docs/architecture.md section 10.14). Like the dialog it takes gettext as
// an argument, so the headless harness can build it in a Gtk client of its own.

/** The window the group lives in: the parent of its dialog, which also shows its toasts. */
export interface ScriptHost extends Gtk.Window {
    add_toast(toast: Adw.Toast): void;
}

export interface ScriptsParts {
    readonly window: ScriptHost;
    readonly settings: Gio.Settings;
    readonly folder: Gio.File;
    readonly texts: ScriptTexts;
}

export interface ScriptsPrefs {
    readonly group: Adw.PreferencesGroup;
    /** Opens the approval dialog of the file of this name, or says why there is none. */
    review(fileName: string): void;
    /** Test hook: settles when the last read of the folder has ended. */
    reading(): Promise<void>;
    destroy(): void;
}

interface Context extends ScriptsParts {
    readonly cancellable: Gio.Cancellable;
    dialog: Adw.Dialog | null;
    asked: number;
}

function refusalText(refusal: Refusal, { gettext: _ }: ScriptTexts): string {
    switch (refusal) {
        case 'too-large':
            return _('Cannot run: it is larger than 64 KiB');
        case 'not-utf-8':
            return _('Cannot run: it is not UTF-8 text');
        case 'nul':
            return _('Cannot run: it holds a NUL character');
        case 'no-interpreter':
            return _('Cannot run: it does not start with #!');
        case 'unsafe-name':
            return _('Cannot run: its name has a control or direction character, or is not UTF-8');
        case 'other-owner':
            return _('Cannot run: another user owns it');
        case 'world-writable':
            return _('Cannot run: any user can change it');
    }
}

function readApprovals(settings: Gio.Settings): Map<string, string> {
    const value: unknown = settings.get_value(SCRIPTS_KEY).deepUnpack();
    return parseApprovals(value);
}

// Reads the setting anew, so a change from elsewhere stays.
function writeApproval(settings: Gio.Settings, fileName: string, checksum: string | null): void {
    const entries = withApproval(readApprovals(settings), fileName, checksum);
    settings.set_value(SCRIPTS_KEY, new GLib.Variant('a(ss)', entries));
}

function toast(context: Context, title: string): void {
    // A file name in the title is not markup.
    context.window.add_toast(new Adw.Toast({ title, use_markup: false }));
}

// NOTE: the HIG offers undo for a destructive action in a toast
// (https://developer.gnome.org/hig/patterns/feedback/toasts.html).
function removeApproval(context: Context, fileName: string): void {
    const { settings, window, texts } = context;
    const { gettext: _ } = texts;
    const checksum = readApprovals(settings).get(fileName);
    if (checksum === undefined) return;
    writeApproval(settings, fileName, null);
    const undo = new Adw.Toast({ title: _('Approval removed'), button_label: _('Undo') });
    undo.connect('button-clicked', () => {
        // Undo never takes back a newer choice.
        if (!readApprovals(settings).has(fileName)) writeApproval(settings, fileName, checksum);
    });
    window.add_toast(undo);
}

function present(context: Context, fileName: string, text: string, checksum: string): void {
    // One approval dialog at a time: a newer request takes the older one's place.
    context.dialog?.force_close();
    const dialog = approvalDialog({ fileName, text }, context.texts, () => {
        writeApproval(context.settings, fileName, checksum);
    });
    context.dialog = dialog;
    dialog.connect('closed', () => {
        if (context.dialog === dialog) context.dialog = null;
    });
    dialog.present(context.window);
}

async function review(context: Context, fileName: string): Promise<void> {
    const { folder, cancellable, texts } = context;
    const { gettext: _ } = texts;
    const asked = ++context.asked;
    const { scripts } = await inspectScripts(folder, cancellable, fileName);
    if (asked !== context.asked || cancellable.is_cancelled()) return;
    const found = scripts[0]?.found;
    if (found === undefined) toast(context, _('This script is not in the folder'));
    else if (found === 'unread') toast(context, _('Kompas cannot read this script'));
    else if ('refusal' in found) toast(context, refusalText(found.refusal, texts));
    else present(context, fileName, found.text, found.checksum);
}

// What a row shows, and what it offers.
interface Entry {
    readonly fileName: string;
    readonly subtitle: string;
    readonly offers: 'review' | 'remove' | 'nothing';
}

function entryOf(
    { fileName, found }: FoundScript,
    approvals: ReadonlyMap<string, string>,
    texts: ScriptTexts,
): Entry {
    const { gettext: _ } = texts;
    const entry = (subtitle: string, offers: Entry['offers'] = 'nothing'): Entry => ({
        fileName,
        subtitle,
        offers,
    });
    if (found === 'unread') return entry(_('Kompas cannot read it'));
    if ('refusal' in found) return entry(refusalText(found.refusal, texts));
    switch (approvalState({ fileName, checksum: found.checksum }, approvals)) {
        case 'approved':
            return entry(_('Approved'), 'remove');
        case 'new':
            return entry(_('New, needs approval'), 'review');
        case 'changed':
            return entry(_('Changed since you approved it'), 'review');
    }
}

function lostEntry({ fileName, problem }: LostScript, { gettext: _ }: ScriptTexts): Entry {
    const subtitles = {
        missing: _('The file is missing'),
        'not-executable': _('Cannot run: it is not executable'),
        unread: _('Kompas cannot read it'),
    };
    return { fileName, subtitle: subtitles[problem], offers: 'remove' };
}

// The folder, and the approvals that have no script in it.
interface Listing extends InspectedFolder {
    readonly lost: readonly LostScript[];
}

async function listing({ folder, settings, cancellable }: Context): Promise<Listing> {
    const inspected = await inspectScripts(folder, cancellable);
    const listed = new Set(inspected.scripts.map(({ fileName }) => fileName));
    const unlisted = [...readApprovals(settings).keys()].filter((name) => !listed.has(name));
    return { ...inspected, lost: await lostScripts(folder, unlisted, cancellable) };
}

interface Row {
    readonly row: Adw.ActionRow;
    show(entry: Entry): void;
}

function createRow(context: Context): Row {
    const { gettext: _ } = context.texts;
    let entry: Entry | null = null;
    const row = new Adw.ActionRow({ use_markup: false });
    const remove = new Gtk.Button({
        label: _('Remove Approval'),
        css_classes: ['flat'],
        valign: Gtk.Align.CENTER,
    });
    const next = new Gtk.Image({ icon_name: 'go-next-symbolic' });
    row.add_suffix(remove);
    row.add_suffix(next);
    remove.connect('clicked', () => {
        if (entry !== null) removeApproval(context, entry.fileName);
    });
    row.connect('activated', () => {
        if (entry?.offers === 'review') start(context, entry.fileName);
    });
    return {
        row,
        show: (shown) => {
            entry = shown;
            row.title = shownName(shown.fileName);
            row.subtitle = shown.subtitle;
            row.activatable = shown.offers === 'review';
            next.visible = shown.offers === 'review';
            remove.visible = shown.offers === 'remove';
            // A function, so a `$` in the name is not read as a replacement pattern.
            const name = _('Remove Approval of %s').replace('%s', () => row.title);
            remove.update_property([Gtk.AccessibleProperty.LABEL], [name]);
        },
    };
}

function start(context: Context, fileName: string): void {
    review(context, fileName).catch((thrown: unknown) => {
        // A code only: a name or a text is the user's own.
        if (!context.cancellable.is_cancelled())
            warn(`scripts: reading a script failed: ${errorCode(thrown)}`);
    });
}

// The one row that stands for a list without scripts.
function placeholder({ state }: InspectedFolder, { gettext: _ }: ScriptTexts): [string, string] {
    return state === 'open'
        ? [_('Kompas Runs Nothing From This Folder'), _('Any user can change the folder')]
        : [_('No Scripts'), _('Add a script to the folder and make it executable')];
}

// Keeps the rows and fills them anew, so the row with the focus stays and the page does not
// scroll away.
function rowList(context: Context, group: Adw.PreferencesGroup) {
    const empty = new Adw.ActionRow({ visible: false });
    group.add(empty);
    const rows: Row[] = [];
    return (folder: Listing): void => {
        const approvals = readApprovals(context.settings);
        const entries = [
            ...folder.scripts.map((script) => entryOf(script, approvals, context.texts)),
            ...folder.lost.map((script) => lostEntry(script, context.texts)),
        ];
        for (const { row } of rows.splice(entries.length)) group.remove(row);
        for (const [index, entry] of entries.entries()) {
            let row = rows[index];
            if (row === undefined) {
                row = createRow(context);
                rows.push(row);
                group.add(row.row);
            }
            row.show(entry);
        }
        [empty.title, empty.subtitle] = placeholder(folder, context.texts);
        empty.visible = entries.length === 0;
    };
}

// Reads the folder when asked, and once more when asked during a read.
function reader(context: Context, show: (folder: Listing) => void) {
    let reading: Promise<void> | null = null;
    let asks = 0;
    const read = async (): Promise<void> => {
        let seen: number;
        do {
            seen = asks;
            const folder = await listing(context);
            if (context.cancellable.is_cancelled()) return;
            show(folder);
        } while (seen !== asks);
    };
    const refresh = (): void => {
        asks += 1;
        if (reading !== null) return;
        reading = read()
            .catch((thrown: unknown) => {
                if (!context.cancellable.is_cancelled())
                    warn(`scripts: reading the folder failed: ${errorCode(thrown)}`);
            })
            .finally(() => {
                reading = null;
            });
    };
    return { refresh, done: (): Promise<void> => reading ?? Promise.resolve() };
}

function launch(folder: Gio.File, context: Context): Promise<void> {
    const launcher = new Gtk.FileLauncher({ file: folder });
    return new Promise((resolve, reject) => {
        launcher.launch(context.window, context.cancellable, (_source, result) => {
            try {
                launcher.launch_finish(result);
                resolve();
            } catch (thrown: unknown) {
                reject(coded(thrown));
            }
        });
    });
}

async function openFolder(context: Context): Promise<void> {
    const { folder } = context;
    const path = folder.get_path();
    // Only you may enter a folder that Kompas makes.
    if (path === null || GLib.mkdir_with_parents(path, 0o700) !== 0)
        throw new Error('the folder cannot be made');
    await launch(folder, context);
}

function folderButton(context: Context, made: () => void): Gtk.Button {
    const { gettext: _ } = context.texts;
    const button = new Gtk.Button({
        name: 'kompas-script-folder',
        child: new Adw.ButtonContent({
            icon_name: 'folder-open-symbolic',
            label: _('Open Folder'),
        }),
        css_classes: ['flat'],
        valign: Gtk.Align.CENTER,
    });
    button.connect('clicked', () => {
        openFolder(context)
            .catch((thrown: unknown) => {
                if (context.cancellable.is_cancelled()) return;
                warn(`scripts: opening the folder failed: ${errorCode(thrown)}`);
                toast(context, _('The folder cannot be opened'));
            })
            .finally(made);
    });
    return button;
}

// A system without a free inotify instance has no monitor, and the group works without one.
function watchFolder(folder: Gio.File, changed: () => void): Gio.FileMonitor | null {
    try {
        const monitor = folder.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
        monitor.connect('changed', changed);
        return monitor;
    } catch (thrown: unknown) {
        warn(`scripts: watching the folder failed: ${errorCode(thrown)}`);
        return null;
    }
}

/**
 * The Scripts group: a row for each file of the folder with its state, and one for each
 * approval whose file is missing or not executable. It follows the setting and the folder, and
 * reads the folder again when the window takes the focus, which also catches a change behind a
 * link.
 */
export function scriptsPrefs(parts: ScriptsParts): ScriptsPrefs {
    const { window, settings, folder, texts } = parts;
    const { gettext: _ } = texts;
    const context: Context = {
        ...parts,
        cancellable: new Gio.Cancellable(),
        dialog: null,
        asked: 0,
    };
    const group = new Adw.PreferencesGroup({
        name: 'kompas-scripts',
        title: _('Scripts'),
        description: _(
            'Kompas runs a script only after you approve it, and asks again when the file changes. Approval does not stop a program that already runs as you. It covers the script file, not the programs it calls or the files it reads.',
        ),
    });
    const { refresh, done } = reader(context, rowList(context, group));
    const monitor = watchFolder(folder, refresh);
    const changed = settings.connect(`changed::${SCRIPTS_KEY}`, refresh);
    const focused = window.connect('notify::is-active', () => {
        if (window.is_active) refresh();
    });
    group.header_suffix = folderButton(context, refresh);
    refresh();
    return {
        group,
        review: (fileName) => {
            start(context, fileName);
        },
        reading: done,
        destroy: () => {
            context.cancellable.cancel();
            monitor?.cancel();
            settings.disconnect(changed);
            window.disconnect(focused);
        },
    };
}
