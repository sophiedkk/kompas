import type Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as ShellEntry from 'resource:///org/gnome/shell/ui/shellEntry.js';

// NOTE: docs/architecture.md section 5.6: every keystroke matches the whole text in the shell's
// own thread, so a pasted page is cut. No specification governs this: our own design.
const MAX_LENGTH = 4096;

/**
 * The popup's text entry with the overview's find and clear icons and the shell's Copy and
 * Paste menu (docs/architecture.md sections 5.2 and 5.5).
 */
export class PopupEntry {
    readonly actor: St.Entry;
    readonly #clear: St.Icon;
    readonly #menu: ShellEntry.EntryMenu | null;

    constructor(hintText: string) {
        this.actor = new St.Entry({
            name: 'kompas-entry',
            // NOTE: the shell's search-entry class is always dark (%system_entry in
            // gnome-shell-sass/_drawing.scss, tag 51.2); a plain StEntry follows the style.
            style_class: 'kompas-entry',
            hint_text: hintText,
            can_focus: true,
            x_expand: true,
        });
        this.limit();
        // NOTE: the icons of the overview's entry (js/ui/searchController.js, tag 51.2), styled
        // in stylesheet.css because .search-entry-icon applies only under .search-entry.
        this.actor.set_primary_icon(
            new St.Icon({
                name: 'kompas-entry-find',
                style_class: 'kompas-entry-icon',
                icon_name: 'edit-find-symbolic',
            }),
        );
        this.#clear = new St.Icon({
            name: 'kompas-entry-clear',
            style_class: 'kompas-entry-icon',
            icon_name: 'edit-clear-symbolic',
        });

        // NOTE: POPUP is the action mode of Kompas's own grab (section 5.5), so the toggle
        // shortcut still works while the menu holds its grab above it.
        ShellEntry.addContextMenu(this.actor, { actionMode: Shell.ActionMode.POPUP });
        this.#menu = PopupEntry.#menuOf(this.actor);
        if (this.#menu !== null) this.#menu.actor.name = 'kompas-entry-menu';
    }

    // NOTE: addContextMenu stores the menu as `entry.menu` and destroys it with the entry
    // (js/ui/shellEntry.js, tag 51.2); St.Entry's own type has no such field.
    static #menuOf(entry: St.Entry): ShellEntry.EntryMenu | null {
        return (entry as St.Entry & { menu?: ShellEntry.EntryMenu | null }).menu ?? null;
    }

    /** Holds the entry to `length` characters, or to the usual limit. */
    limit(length = MAX_LENGTH): void {
        this.actor.clutter_text.max_length = length;
    }

    get text(): string {
        return this.actor.get_text();
    }

    /** True while the menu is open and `focus` is inside it or null, so the focus stays Kompas's. */
    menuHolds(focus: Clutter.Actor | null): boolean {
        if (this.#menu?.isOpen !== true) return false;
        // NOTE: BoxPointer.close (js/ui/boxpointer.js, tag 51.2) hides the focused menu in an ease
        // that _easeActor (js/ui/environment.js) ends at once without animations, so the focus is
        // null before PopupMenu.close pops the menu's grab and popModal returns it to the entry.
        return focus === null || this.#menu.actor.contains(focus);
    }

    // NOTE: js/ui/searchController.js (tag 51.2) sets the clear icon only while the entry
    // holds text: StEntry keeps room for a hidden icon (st_entry_allocate, st-entry.c).
    syncClearIcon(): void {
        this.actor.set_secondary_icon(this.text === '' ? null : this.#clear);
    }

    /** Closes the menu at once, which pops its modal grab (PopupMenuManager, js/ui/popupMenu.js). */
    closeMenu(): void {
        if (this.#menu?.isOpen === true) this.#menu.close({ animate: false });
    }

    // NOTE: ClutterText's input focus grabs the key focus when a reset clears the composed word,
    // also during its own focus-out (clutter-text.c, clutter-key-focus.c, Mutter 51.2).
    /**
     * Takes back the focus flag that closing while composing leaves on the text, without which
     * its next grab_key_focus does nothing and typing stays dead (section 5.14).
     */
    releaseFocus(): void {
        const text = this.actor.clutter_text;
        const focus = global.stage.key_focus;
        if (focus === text || !text.has_key_focus()) return;
        global.stage.set_key_focus(text);
        global.stage.set_key_focus(focus);
    }

    /**
     * Focuses the text through the stage: after a word was composed, the same leftover flag
     * makes the entry's grab_key_focus stop short of its text (section 5.14).
     */
    takeFocus(): void {
        global.stage.set_key_focus(this.actor.clutter_text);
    }

    /** Destroys the clear icon, which the entry does not hold while it is empty. */
    destroy(): void {
        this.actor.set_secondary_icon(null);
        this.#clear.destroy();
    }
}
