import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import { parseScriptSettings, type ScriptSettings } from './lib/scripts.js';
import { shownName, type ShownText, showText } from './lib/shown-text.js';
import { numberLines } from './prefs-script-gutter.js';

// The approval dialog (docs/architecture.md section 10.14). It imports nothing of the
// preferences process and takes gettext as an argument, so the headless harness can build it
// in a Gtk client of its own.

/** The preferences' gettext. */
export interface ScriptTexts {
    readonly gettext: (message: string) => string;
    readonly ngettext: (single: string, plural: string, n: number) => string;
}

/** The file to approve: its name, and the text that the checksum is made of. */
export interface ScriptToApprove {
    readonly fileName: string;
    readonly text: string;
}

function label(text: string, ...classes: string[]): Gtk.Label {
    // The user's text is plain: a Gtk label reads no markup unless asked.
    return new Gtk.Label({
        label: text,
        wrap: true,
        wrap_mode: Pango.WrapMode.WORD_CHAR,
        xalign: 0,
        css_classes: classes,
    });
}

// What the script asks for and shows, from its settings.
function behaviour({ hint, message }: ScriptSettings, texts: ScriptTexts): string {
    const { gettext: _ } = texts;
    const lines: string[] = [];
    if (hint !== null) {
        const asks =
            hint === ''
                ? _('Asks you for text')
                : _('Asks you for text: %s').replace('%s', () => hint);
        lines.push(asks);
    }
    if (message) lines.push(_('Shows one line of its output'));
    if (lines.length === 0) lines.push(_('Asks for no text and shows no output'));
    return lines.join('\n');
}

function facts(shown: ShownText, settings: ScriptSettings, texts: ScriptTexts): string {
    const { ngettext } = texts;
    const count = ngettext('%d line', '%d lines', shown.lines).replace('%d', String(shown.lines));
    return `${count}\n${behaviour(settings, texts)}`;
}

// What the text can hide even with every character shown.
function warnings(script: ShownText, { gettext: _ }: ScriptTexts) {
    const warning = (name: string, text: string, visible: boolean, style = 'warning') => {
        const shown = label(text, style);
        shown.name = name;
        shown.visible = visible;
        return shown;
    };
    return [
        warning(
            'kompas-script-rtl',
            _(
                'This script has right-to-left letters. They can show in another order than they run in',
            ),
            script.rightToLeft,
        ),
        warning(
            'kompas-script-mixed',
            _(
                'This script has words with letters of another alphabet or style, which can look like other words',
            ),
            script.mixedScripts,
        ),
        warning(
            'kompas-script-encoding',
            _(
                'This script sets its own text encoding, so the program that runs it can read something else than you see here',
            ),
            script.ownEncoding,
        ),
        warning(
            'kompas-script-look-alikes',
            _('A marked character is not the plain one that it can look like'),
            script.lookAlikes,
            'dim-label',
        ),
    ];
}

function textView(shown: ShownText, name: string): Gtk.TextView {
    // NOTE: the caret shows, so a screen reader follows it line by line; the arrow and page
    // keys then move it and the view scrolls along (gtk_text_view_move_cursor in
    // gtk/gtktextview.c, GTK 4.24.2). Approve still waits for the end to be in view.
    const view = new Gtk.TextView({
        name: 'kompas-script-text',
        editable: false,
        accepts_tab: false,
        monospace: true,
        wrap_mode: Gtk.WrapMode.WORD_CHAR,
        top_margin: 12,
        bottom_margin: 12,
        left_margin: 12,
        right_margin: 12,
    });
    // A script is read left to right, also in a right-to-left session.
    view.set_direction(Gtk.TextDirection.LTR);
    view.update_property([Gtk.AccessibleProperty.LABEL], [name]);
    const { buffer } = view;
    const mark = new Gtk.TextTag({
        name: 'mark',
        // Half clear, so it shows on a light and on a dark view.
        background: 'rgba(230, 97, 0, 0.35)',
        weight: Pango.Weight.BOLD,
    });
    buffer.tag_table.add(mark);
    for (const piece of shown.pieces) {
        const from = buffer.get_char_count();
        buffer.insert(buffer.get_end_iter(), piece.text, -1);
        if (piece.mark)
            buffer.apply_tag(mark, buffer.get_iter_at_offset(from), buffer.get_end_iter());
    }
    return view;
}

function endInView(view: Gtk.TextView): boolean {
    if (!view.get_mapped()) return false;
    const visible = view.get_visible_rect();
    if (visible.height <= 0) return false;
    const end = view.get_iter_location(view.buffer.get_end_iter());
    return end.y + end.height <= visible.y + visible.height;
}

// Calls `seen` once the visible area holds the end of the text.
function watchEnd(
    dialog: Adw.Dialog,
    scroller: Gtk.ScrolledWindow,
    view: Gtk.TextView,
    seen: () => void,
): void {
    let idle = 0;
    let done = false;
    // NOTE: GtkTextView measures the lines outside the view in an idle at GDK_PRIORITY_REDRAW + 5,
    // and counts them as 0 high until then (gtk_text_view_invalidate, gtk/gtktextview.c, GTK
    // 4.24.2). This runs at a lower priority, so only once every line has its height.
    const check = (): void => {
        if (done || idle !== 0) return;
        idle = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            idle = 0;
            if (endInView(view)) {
                done = true;
                seen();
            }
            return GLib.SOURCE_REMOVE;
        });
    };
    const adjustment = scroller.get_vadjustment();
    adjustment.connect('changed', check);
    adjustment.connect('value-changed', check);
    view.connect('map', check);
    dialog.connect('closed', () => {
        done = true;
        if (idle !== 0) GLib.source_remove(idle);
        idle = 0;
    });
}

function header(cancel: Gtk.Button, approve: Gtk.Button): Adw.HeaderBar {
    const bar = new Adw.HeaderBar({
        show_start_title_buttons: false,
        show_end_title_buttons: false,
    });
    bar.pack_start(cancel);
    bar.pack_end(approve);
    return bar;
}

function content(children: readonly Gtk.Widget[]): Gtk.Box {
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        margin_top: 12,
        margin_bottom: 12,
        margin_start: 12,
        margin_end: 12,
    });
    for (const child of children) box.append(child);
    return box;
}

// The two buttons, and the sentence that says why Approve does not work until `unlock`.
function decision({ gettext: _ }: ScriptTexts) {
    const why = _('Scroll to the end of the script to approve it');
    const pending = label(why, 'dim-label');
    pending.name = 'kompas-script-pending';
    const cancel = new Gtk.Button({ name: 'kompas-script-cancel', label: _('Cancel') });
    const confirm = new Gtk.Button({
        name: 'kompas-script-approve',
        label: _('Approve'),
        css_classes: ['suggested-action'],
        sensitive: false,
    });
    confirm.update_property([Gtk.AccessibleProperty.DESCRIPTION], [why]);
    const unlock = (): void => {
        confirm.sensitive = true;
        confirm.reset_property(Gtk.AccessibleProperty.DESCRIPTION);
        // Kept in the layout, so the text does not grow under the pointer.
        pending.opacity = 0;
        pending.update_state([Gtk.AccessibleState.HIDDEN], [true]);
    };
    return { cancel, confirm, pending, unlock };
}

/**
 * The dialog that shows `script` and calls `approve` when you press Approve. Approve works
 * once the visible area has held the end of the text. Nothing is its default widget and Cancel
 * has the focus, so Enter as it opens approves nothing.
 */
export function approvalDialog(
    script: ScriptToApprove,
    texts: ScriptTexts,
    approve: () => void,
): Adw.Dialog {
    const { gettext: _ } = texts;
    const shown = showText(script.text);
    const view = textView(shown, _('Text of the script'));
    const scroller = new Gtk.ScrolledWindow({
        child: view,
        hscrollbar_policy: Gtk.PolicyType.NEVER,
        vexpand: true,
        min_content_height: 120,
        css_classes: ['card'],
        overflow: Gtk.Overflow.HIDDEN,
    });
    numberLines(scroller, view, shown.lines);
    const { cancel, confirm, pending, unlock } = decision(texts);
    const name = label(shownName(script.fileName), 'heading');
    name.name = 'kompas-script-name';
    const about = label(facts(shown, parseScriptSettings(script.text), texts));
    about.name = 'kompas-script-facts';
    const toolbar = new Adw.ToolbarView({
        content: content([name, about, ...warnings(shown, texts), scroller, pending]),
    });
    toolbar.add_top_bar(header(cancel, confirm));
    const dialog = new Adw.Dialog({
        title: _('Approve Script'),
        content_width: 640,
        content_height: 600,
        child: toolbar,
        focus_widget: cancel,
    });
    cancel.connect('clicked', () => {
        dialog.close();
    });
    confirm.connect('clicked', () => {
        approve();
        dialog.close();
    });
    watchEnd(dialog, scroller, view, unlock);
    return dialog;
}
