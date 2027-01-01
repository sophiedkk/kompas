import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

// The preferences' gettext, handed in, so the headless harness can build the dialog outside
// the preferences process (docs/architecture.md section 13.2).
type Translate = (text: string) => string;

interface Key {
    readonly title: string;
    /** In the syntax of Adw.ShortcutLabel, where a space separates two keys. */
    readonly accelerator: string;
    readonly subtitle?: string;
}

interface Section {
    readonly title: string;
    readonly keys: readonly Key[];
}

// NOTE: docs/architecture.md section 9.3: the keys of `listKey`, `arrowKey`, `ctrlHeld` and the
// popup's Backspace (src/keys.ts, src/popup.ts). Our own design.
function sections(_: Translate): readonly Section[] {
    return [
        {
            title: _('Results'),
            keys: [
                { title: _('Select the previous or next result'), accelerator: 'Up Down' },
                {
                    title: _('Move along the icons'),
                    accelerator: 'Left Right',
                    subtitle: _('While the text cursor is at the end'),
                },
                { title: _('Run the selected result or action'), accelerator: 'Return' },
                { title: _('Open a new window of an app'), accelerator: '<Control>Return' },
            ],
        },
        {
            title: _('Popup'),
            keys: [
                { title: _('Show or hide the actions'), accelerator: 'Tab Menu <Shift>F10' },
                { title: _('Show or hide the preview'), accelerator: 'F9' },
                { title: _('Go back or close Kompas'), accelerator: 'Escape' },
                {
                    title: _('Leave the clipboard history'),
                    accelerator: 'BackSpace',
                    subtitle: _('While the search is empty'),
                },
            ],
        },
    ];
}

/** The dialog that lists the popup's keys. */
export function keyboardDialog(_: Translate): Adw.ShortcutsDialog {
    const dialog = new Adw.ShortcutsDialog();
    for (const { title, keys } of sections(_)) {
        const section = new Adw.ShortcutsSection({ title });
        for (const key of keys) section.add(new Adw.ShortcutsItem(key));
        dialog.add(section);
    }
    return dialog;
}

/**
 * The Keyboard group, whose row opens the keys, as Ctrl+? does
 * (docs/architecture.md section 9.3).
 */
export function keyboardGroup(window: Gtk.Window, _: Translate): Adw.PreferencesGroup {
    // NOTE: adw-dialog.c (libadwaita 1.10.0) limits events to the dialog once it has them, but
    // two presses can both reach the window first, so the open dialog is remembered.
    let shown: Adw.ShortcutsDialog | null = null;
    const show = (): void => {
        if (shown !== null) return;
        shown = keyboardDialog(_);
        shown.connect('closed', () => {
            shown = null;
        });
        shown.present(window);
    };
    const row = new Adw.ActionRow({
        name: 'kompas-keys-row',
        title: _('Keyboard Shortcuts'),
        subtitle: _('The keys of the popup'),
        activatable: true,
    });
    row.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic' }));
    row.connect('activated', show);
    const group = new Adw.PreferencesGroup({ title: _('Keyboard') });
    group.add(row);

    // NOTE: the HIG opens the keyboard shortcuts dialog with Ctrl+?
    // (https://developer.gnome.org/hig/reference/keyboard.html).
    const controller = new Gtk.ShortcutController();
    controller.add_shortcut(
        new Gtk.Shortcut({
            trigger: Gtk.ShortcutTrigger.parse_string('<Control>question'),
            action: Gtk.CallbackAction.new(() => {
                show();
                return true;
            }),
        }),
    );
    window.add_controller(controller);
    return group;
}
