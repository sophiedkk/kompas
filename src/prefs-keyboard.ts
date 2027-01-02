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

// NOTE: docs/architecture.md section 9.3: the keys of `listKey`, `arrowKey`, `pressedSymbol`,
// `ctrlHeld` and the popup's Backspace (src/keys.ts, src/popup.ts). Our own design.
function sections(_: Translate): readonly Section[] {
    return [
        {
            title: _('Results'),
            keys: [
                {
                    title: _('Select the Previous or Next Result'),
                    accelerator: 'Up Down <Control>p <Control>n',
                },
                { title: _('Move a Page Up or Down'), accelerator: 'Page_Up Page_Down' },
                {
                    title: _('Move Along the Icons'),
                    accelerator: 'Left Right',
                    subtitle: _('While the text cursor is at the end'),
                },
                { title: _('Run the Selected Result or Action'), accelerator: 'Return' },
                { title: _('Open a New Window of an App'), accelerator: '<Control>Return' },
            ],
        },
        {
            title: _('Popup'),
            keys: [
                { title: _('Show or Hide the Actions'), accelerator: 'Tab Menu <Shift>F10' },
                { title: _('Show or Hide the Preview'), accelerator: 'F9' },
                { title: _('Go Back or Close Kompas'), accelerator: 'Escape' },
                {
                    title: _('Leave the Clipboard History or a Script’s Text'),
                    accelerator: 'BackSpace',
                    subtitle: _('While the search is empty'),
                },
                { title: _('Open the Preferences'), accelerator: '<Control>comma' },
                { title: _('Show the Keyboard Shortcuts'), accelerator: '<Control>question' },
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
 * (docs/architecture.md section 9.3). `show` opens them too.
 */
export function keyboardGroup(
    window: Gtk.Window,
    _: Translate,
): { readonly group: Adw.PreferencesGroup; readonly show: () => void } {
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
    return { group, show };
}
