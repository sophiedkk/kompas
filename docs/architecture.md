# Kompas architecture

Kompas is a keyboard launcher for GNOME Shell 51. You press a shortcut, type, and pick an app, an open window, a search provider result or a command. This document is the design record: it describes the design as it stands, and code and issues cite its section numbers. Each decision names its ground. Where nothing outside the project governs a decision, the text says "No specification governs this: our own design."

## 1. Purpose and scope

### 1.1 Purpose

Kompas gives GNOME Shell one popup for launching apps, switching windows, using the search providers you already have, and running commands. The extension is named Kompas (`kompas` in identifiers) and has these fixed identifiers:

- **UUID:** `kompas@sophiedkk.github.io`
- **GSettings schema:** `org.gnome.shell.extensions.kompas`
- **License:** GPL-3.0-or-later
- **Target:** GNOME Shell 51 only (`"shell-version": ["51"]` in `metadata.json`)
- **Session mode:** the user session only. `metadata.json` has no `session-modes` key, so Kompas is disabled while the screen is locked.

`metadata.json` has `uuid`, `name`, `description`, `shell-version`, `url`, `settings-schema` (`org.gnome.shell.extensions.kompas`) and `gettext-domain` (the UUID). It has no `version` key, which extensions.gnome.org sets, and no `session-modes`, which the review guidelines say to drop for a user-only extension.

Ground: the `uuid`, `shell-version` and `session-modes` fields, and `user` as the default session mode, are defined in the extension anatomy at <https://gjs.guide/extensions/overview/anatomy.html>; the rules for the other keys are in <https://gjs.guide/extensions/review-guidelines/review-guidelines.html>. GNOME Shell matches each `shell-version` entry as a prefix, so `"51"` covers every 51.x release (`js/ui/extensionSystem.js`, tag 51.2). The name, license and single target version are our own design.

### 1.2 Why Kompas exists

Kompas replaces a fork of Search Light. Search Light borrows the overview's search entry and result list. It reparents `Main.overview.searchEntry` and `Main.overview.searchController`, and it overrides `Main.overview.toggle`, `Main.overview.hide` and `SearchResult.prototype.activate`. That borrowing caused three failures:

- a shell abort when the popup closed, because a focus handler re-entered `hide()` while Clutter unrealized a still-mapped actor;
- a paste bug, because the override of `activate` kept the popup open after a result ran;
- broken overview search after the extension was disabled.

Kompas never touches overview actors and draws its own popup (section 5). The overview exposes the actors as the getters `searchController` and `searchEntry`, and `SearchResult.activate()` calls `Main.overview.toggle()` to close the overview. Both facts are in GNOME Shell 51.2, `js/ui/overview.js` and `js/ui/search.js`. Kompas does not depend on either.

### 1.3 Non-goals

- Publishing on extensions.gnome.org. Kompas is installed from a zip for now.
- Web search, or anything that sends data off the machine. The optional language mode (section 11) talks to localhost only.
- GNOME Shell versions before 51.

Ground: No specification governs this: our own design.

## 2. Sources

Decisions cite one of these grounds, or say that no specification governs them.

- **GNOME Shell source at tag 51.2** (<https://gitlab.gnome.org/GNOME/gnome-shell>), cited by path, for example `js/ui/overview.js`. Tag 51.2 matches the installed `gnome-shell-51.2` package.
- **Mutter source at tag 51.2** (<https://gitlab.gnome.org/GNOME/mutter>) for keybindings, grabs and the headless backend, and **GLib at tag 2.90.2** (<https://gitlab.gnome.org/GNOME/glib>), the version GNOME 51 ships, for `GDesktopAppInfo`.
- **GJS guide for extensions** (<https://gjs.guide/extensions/>): anatomy, the review guidelines, translations and preferences.
- **GLib, GIO and GTK API documentation** (<https://docs.gtk.org/>) and the **Mutter API documentation** (<https://mutter.gnome.org/>). These pages document the newest release, which can be past 51, so a claim from them is also checked against the installed 51.2 typelib.
- **freedesktop specifications:** the Desktop Entry Specification 1.5 (<https://specifications.freedesktop.org/desktop-entry/1.5/>) and the XDG Base Directory Specification 0.8 (<https://specifications.freedesktop.org/basedir/0.8/>).
- **D-Bus interface XML** in GNOME Shell under `data/dbus-interfaces/`, for example `org.gnome.ShellSearchProvider2.xml` and `org.gnome.Shell.Extensions.xml`.
- **GSettings schemas** that GNOME Shell, Mutter and gnome-settings-daemon 51 install, for schema ids and key types.
- **The extensions tool** in GNOME Shell (`subprojects/extensions-tool/`, tag 51.2), for what `gnome-extensions pack` and `install` do.

The record cites no internal document or other extension as an authority.

## 3. Overview

### 3.1 Components

```mermaid
flowchart TD
    Shortcut["Shortcut (GSettings, IGNORE_AUTOREPEAT)"] --> Popup
    Popup["Popup UI (St widgets, keyboard, preview pane later)"] -->|typed text| Engine
    Engine["Query engine (ask, merge, rank)"] --> Popup
    Engine --> Apps["Apps (Shell.AppSystem)"]
    Engine --> Windows["Windows (Meta.Display)"]
    Engine --> Providers["Search provider client (D-Bus)"]
    Engine --> Commands["Command modules (v0.3.0)"]
    Engine <--> History["Pick history (JSON file)"]
    Popup -->|chosen result and action| Runner["Action runner (open, copy, paste back)"]
    Runner --> History
    Runner --> Apps
    Runner --> Windows
    Runner --> Providers
    Runner --> Commands
    Lang["Language mode (Ollama on localhost, optional)"] -.->|picks a Kompas command| Commands
    Popup -.-> Lang
    Prefs["Preferences window (prefs.js)"] --> Settings[("GSettings")]
    Settings --> Popup
    Settings --> Engine
```

### 3.2 Component roles

- **Popup UI:** draws the entry and the result list with Kompas's own `St` widgets and handles the keyboard. A preview pane is added later.
- **Query engine:** sends the typed text to each source, merges the answers, ranks them and hands the list to the popup.
- **Pick history:** one JSON file that records what you picked for which prefix (section 8).
- **Action runner:** runs the default or chosen action of a result: open, copy, or paste back into the previous window (section 7).
- **Command modules:** results that run a built-in command, from v0.3.0 (section 10).
- **Language mode:** an optional local model that maps a sentence to one of Kompas's own commands (section 11). It is off by default.
- **Preferences window:** a libadwaita window that edits the settings (section 9).

Ground: the file layout (`extension.js`, `prefs.js`, `metadata.json`, `schemas/`) comes from <https://gjs.guide/extensions/overview/anatomy.html>. No specification governs the split into these components: our own design.

### 3.3 Source layout

Code that needs no GNOME import (matching, ranking, history arithmetic, query merging) lives in modules that Vitest can load. Code that imports `gi://` or `resource:///` modules stays in thin adapter modules that call the plain code. Declaration files live in `types/`, outside `src/`, so the per-file transpile (section 12.2) does not turn them into empty modules. This split lets unit tests cover the logic without a shell (section 13).

Ground: No specification governs this: our own design.

## 4. Extension lifecycle

### 4.1 Enable and disable

`enable()` creates every object, connects every signal and adds every main loop source. `disable()` undoes all of `enable()`: after it returns, nothing of Kompas runs. Module scope and the `Extension` constructor create no GObject (no `Gio.Settings`, no `St` widget) and connect no signal. Static data and built-in types such as `Map` are allowed, and anything they hold is cleared in `disable()`.

When a step of `enable()` throws, `enable()` calls `disable()` and rethrows. The shell catches the error, logs it and sets the extension's state to ERROR without calling `disable()` itself, so partial work would otherwise stay connected.

Ground: the review guidelines at <https://gjs.guide/extensions/review-guidelines/review-guidelines.html> require that an extension creates nothing before `enable()` and that `disable()` destroys every object, disconnects every signal and removes every main loop source. `_callExtensionEnable` in `js/ui/extensionSystem.js` (tag 51.2) shows the error path.

### 4.2 Resources that `disable()` releases

- Every signal connects with `emitter.connectObject(..., tracker)` and disconnects with `emitter.disconnectObject(tracker)` for each emitter (section 4.3).
- Every actor Kompas adds is destroyed.
- Every `GLib.timeout_add` and `GLib.idle_add` source is removed.
- The shortcut is removed with `Main.wm.removeKeybinding(name)`.
- The popup's modal grab is released, and the popup is removed from the chrome before it is destroyed (section 5.5).
- Every `Gio.Cancellable` is cancelled: the provider calls of section 6.3 (also on close) and the history read and write of section 8.2.
- Every virtual input device (section 7.2) and extra `Gio.Settings` object (`org.gnome.shell` in section 5.7, `org.gnome.desktop.search-providers` in section 6.3) is dropped and its field set to null, after its signals are disconnected.

The order matters in three places. The shortcut goes first, so it cannot open a popup that is being destroyed. The popup goes before the paste-back module, because closing the popup ends its paste session (section 7.2). The history closes after everything that can record a pick (section 8.2). Otherwise the order is free.

Ground: `Main.wm.addKeybinding` and `removeKeybinding` are in `js/ui/windowManager.js` (tag 51.2). `removeKeybinding` calls `allowKeybinding(name, Shell.ActionMode.NONE)` when the display removes the binding, so Kompas does not call `allowKeybinding` itself for a binding it added this way.

### 4.3 Signal trackers

Each owner keeps a tracker per lifetime, so ending a lifetime disconnects only its own signals. The extension tracks the settings it watches for as long as it is enabled. The popup keeps one tracker for its own lifetime and one for the signals that live only while it is open, and closing the popup disconnects only the second. The shortcut and app modules keep their own. A paste back keeps one per wait (section 7.2), because that wait runs after the popup has closed.

A tracker is a plain object. The shell's `connectObject` and `disconnectObject` work per emitter: `emitter.disconnectObject(tracker)` disconnects that emitter's signals for the tracker, and there is no call that disconnects every emitter at once. So each module that connects a signal also keeps the list of emitters it connected and disconnects each one. Kompas uses `connectObject` because the shell installs it on `GObject.Object.prototype` for all code in the shell process (`js/ui/environment.js`), so it is part of the environment every extension runs in. `TransientSignalHolder` is a class that only the internal module `js/misc/signalTracker.js` exports, so Kompas does not import it.

`prefs.js` runs in the separate preferences process (section 9.2), where `connectObject` does not exist. There it connects with plain `connect()` on widgets and settings that the window owns. On the window's `close-request` it disconnects its handlers on the settings object, removes the two `Gio.Settings.bind()` bindings with `Gio.Settings.unbind()` and cancels the `ListExtensions()` call that may still run; the widgets' own handlers end with the widgets.

Ground: `connectObject` and `disconnectObject` in `js/misc/signalTracker.js`, installed by `js/ui/environment.js` (tag 51.2); the preferences host in `org.gnome.Shell.Extensions.src.gresource` (51.2) has no signal tracker. No specification governs the two trackers or the plain object: our own design. A single shared tracker disconnected the extension's long-lived signals on every close in the Search Light fork.

### 4.4 Re-entrant handlers and state

- A handler for input or key focus changes no actors when the change can re-enter the same handler. It marks the state first, disconnects the handler, and then changes the actors, or it defers the change to an idle callback.
- `open()` and `close()` are safe in any order, including both in the same tick.
- `close()` sets the `closing` state before it changes any actor, so a second call returns at once.
- The popup's state (`closed`, `open`, `closing`) is a UI state, not a lifecycle guard. The gjs.guide best practices advise against flags like `_destroyed` that guard against improper lifecycle calls: an object is destroyed once and set to null afterwards, and Kompas follows that.

Ground: <https://gjs.guide/extensions/review-guidelines/best-practices.html> for lifecycle flags. No specification governs the popup state: our own design, from the shell abort recorded in section 1.2.

### 4.5 Timers

A timer callback that throws is logged and dropped. It never stops the timer or leaves a source behind.

Ground: No specification governs this: our own design.

### 4.6 Signal names and logging

- Check every GNOME Shell signal name in the source before you connect to it. A wrong name fails without an error. The `Overview` class emits `showing`, `shown`, `hiding` and `hidden` (`js/ui/overview.js`, tag 51.2), not `overview-showing` or `overview-hidden`.
- Logs carry result ids and counts. They never carry typed text or clipboard contents.

Ground: for signal names, `js/ui/overview.js` (tag 51.2). For logging, no specification governs this: our own design.

### 4.7 Errors from sources and actions

The popup searches on every keystroke and activates a result on Enter or a click, inside its key and button handlers, so an exception there would reach the shell's event handling. `CombinedSource` runs the apps, windows and providers searches one by one through `contained` in `src/lib/contain.ts`. A search that throws is logged as `<source> search failed` and adds no results, and the other sources still fill the list. `Popup` closes before it activates a result (section 5.5), and an `activate()` that throws is logged as `activating <result id> failed`, so the popup stays closed.

A log line names the error and its top stack frame by file name, and leaves out the error message, because a message can carry typed text (section 4.6). A provider chooses its own result ids, and an id can hold the search terms, so a provider result is logged as `provider:<desktop id>` only. Provider calls keep their own handling (section 6.3): they log the D-Bus error name, never its message.

Ground: no specification governs this: our own design. Result identifiers "may be chosen freely by the provider" (`GetInitialResultSet` in `data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml`, tag 51.2).

## 5. Popup and keyboard

### 5.1 Own widgets, no overview actors

The popup is a tree of Kompas's own `St` widgets. It is added with `Main.layoutManager.addTopChrome(actor)` and removed with `Main.layoutManager.removeChrome(actor)` before it is destroyed, so the input region follows its size and visibility. Kompas never reparents `Main.overview.searchEntry` or the search controller, and never overrides a `Main.overview` method or `SearchResult.prototype`.

Ground: `addTopChrome` and `removeChrome` in `js/ui/layout.js` (tag 51.2); `Main.uiGroup` is an alias of `Main.layoutManager.uiGroup` (`js/ui/main.js`). No specification governs the rule against overview actors: our own design, from the failures in section 1.2.

### 5.2 Look

The popup follows the shell theme in plain GNOME style. It has no blur.

Each result row shows, from left to right, a column for the kind icon, the result's own icon, and its text on two lines. Line 1 is the name. Line 2 is smaller and dimmed: for a window the name of the app that owns it, for an app the `Comment` of its desktop file (`get_description()`). A result with nothing for line 2 (a window without an app, an app without a comment) has a one-line row. Each line is cut with an ellipsis, because an `St.Label` ellipsizes at the end and does not wrap. Only a window row shows a kind icon, `focus-windows-symbolic` from the Adwaita icon theme. App rows and search provider rows (section 6.3) show none, as in the overview: `window-new-symbolic` reads as "new window" while Enter on a running app switches to it, so the window symbol marks the exception (owner decision 2026-12-19, issue #118). The kind column keeps its width on every row, because the stylesheet sets its `width` and in St `width` also sets `min-width` and `max-width`, so the icons and text of all rows start at the same x. The dimming is the label's opacity (70%), because St's CSS has no opacity property and a fixed colour would ignore the theme. Rows are 3.75em high with 1em of padding at each side, and the list scrolls after 8 rows; a shell check holds that the list's `max-height` fits 8 rows.

**Accessible names.** Every row a screen reader can reach has a short name, as the HIG asks of every element (<https://developer.gnome.org/hig/guidelines/accessibility.html>). A result row, and the header of the action list, sets `label_actor` to its line 1 label and adds an `Atk.RelationType.DESCRIBED_BY` relation to its line 2 label when it has one, as the overview's `ListSearchResult` does (`js/ui/search.js`, tag 51.2). An action row sets `label_actor` to its action label. St turns `label_actor` into a `LABELLED_BY` relation (`st_widget_update_accessible_label` in `src/st/st-widget.c`, tag 51.2). The row's own `get_name()` stays empty, because the row sets no `accessible_name` and an `StButton` without a `label` has none (`st_button_accessible_get_name` in `src/st/st-button.c`), so a screen reader takes the name from that relation, as it does for the overview's rows.

The box is 40em wide, with 1.25em of padding above and below, 1.5em at the sides, and 1em between the entry and the list. The entry has 0.6em by 0.9em of padding and 1.15em text. The app icon is 2em, and the kind column and its icon 1.1em. All sizes are in em, and `StIcon` reads `icon-size` as a length, em included, so the box, the entry, the rows and the icons grow and shrink together with the system's text size. The `text-scaling-factor` key of `org.gnome.desktop.interface` sets Clutter's `font-dpi` (`update_font_dpi` in `src/backends/meta-settings.c`, Mutter 51.2), St converts an em length through that resolution (`get_length_from_term` in `src/st/st-theme-node.c`, GNOME Shell 51.2), and a resolution change makes the theme context emit `changed`, which restyles every widget on the stage (`st_theme_context_changed` in `src/st/st-theme-context.c` and `on_theme_context_changed` in `src/st/st-widget.c`, same tag), so an open popup follows a change at once. Kompas has no size setting of its own, because the system's text size already scales the popup and the GNOME HIG asks for few settings (<https://developer.gnome.org/hig/principles.html>). The entry is a plain `StEntry` without the shell's `search-entry` class, because that class is styled as `%system_entry`, which is always dark, while a plain entry follows the light and dark style.

The entry has the overview's two icons (`src/entry.ts`). Its primary icon is `edit-find-symbolic`. Its secondary icon is `edit-clear-symbolic`, set on `text-changed` only while the entry holds text and removed when it is empty, because `StEntry` keeps room for a secondary icon even when that icon is hidden. A click on the clear icon emits `secondary-icon-clicked`, and Kompas empties the entry there. The empty text then searches again, which shows the empty state (section 5.7), and the popup stays open with the key focus in the entry. The `text-changed` handler removes the clear icon inside that click handler, as the overview's controller does; removing it cannot emit the same signal again (section 4.4). The shell sizes its icons with `.search-entry .search-entry-icon`, which matches only under the `search-entry` class, so Kompas styles them as `.kompas-entry-icon` in its own `stylesheet.css`: `icon-size: 1em` of the entry's text and `0.25em` of padding at each side, close to the shell's 16 px and 4 px at 11 pt. The popup keeps the clear icon while the entry does not hold it and destroys it with the popup.

Line 1 shows the part of the name that the typed text matched in bold. The overview bolds the search terms in the description line of a list result with `Highlighter`; Kompas bolds the name, which is the line it matches. `matchRanges` in `src/lib/match.ts` finds that part in the folded name the way the ranking finds it (section 6.1): the start of the name, else the first word that starts with the query, else the first place that contains it. A name matched through a keyword, a generic name, a program name or, for a window, the app's name has no bold part, because the name does not contain the query. Kompas computes its own ranges because the overview's `Highlighter` does not fold accents, so "cafe" would match "Café" and show no bold. Folding (NFD without combining marks) changes the length of a name, for example a name stored in NFD or with Hangul syllables, which NFD splits into jamo, so each folded index is mapped back to the character it came from, and a combining mark joins the letter before it. A window title is treated like an app name. A search provider matches names its own way, so Kompas bolds the provider's terms, joined with spaces, with the same rule; that keeps all rows alike. The row cuts the name at the range, escapes each piece with `GLib.markup_escape_text`, wraps the matched piece in `<b>` and sets the result with `clutter_text.set_markup`, so a name with `<` or `&` shows as written. `set_markup` stores the parsed text, so the label's `text` stays the plain name for screen readers. A row without a bold part keeps plain text. A shell check reads the bold ranges back from the label's Pango layout.

In high contrast line 2 is not dimmed and the name is bold, as the shell's own search results do (`.list-search-result-description` takes the full foreground colour and `.list-search-result-title` turns bold under `$contrast == 'high'` in `_search-results.scss`). An extension stylesheet has no high-contrast variant: the shell picks `stylesheet-dark.css`, `stylesheet-light.css` or `stylesheet.css` by colour scheme only. So Kompas reads `St.Settings.get().high_contrast`, which follows `org.gnome.desktop.a11y.interface high-contrast`. It sets the class `kompas-high-contrast` on the box, which `stylesheet.css` uses to bold the names, and gives line 2 full opacity. It applies the setting when the popup opens and, through `notify::high-contrast` on the open popup's tracker (section 4.3), while it is open, because the shell reloads its own theme on that signal at once and the popup's menu classes change with it.

Every left or right padding and margin in `stylesheet.css` comes as an `:ltr` and `:rtl` pair, as the shell writes them in `_popovers.scss`, so the action rows' 5.9em indent (section 7.1) sits on the side the text starts from in a right-to-left locale. St adds the `ltr` or `rtl` pseudo class to every widget's theme node from the actor's text direction. Padding that is the same on both sides, such as the rows' `padding: 0 1em`, needs no pair.

The two lines and the kind column follow COSMIC's launcher (cosmic-launcher `src/app.rs` at commit `778f8945`), which is prior art and not an authority. COSMIC puts the app's comment on line 2 of a window row; Kompas puts the app name there, because a window title does not always say which app it belongs to.

Ground: `Highlighter` in `js/misc/util.js` (tag 51.2) escapes each piece with `GLib.markup_escape_text` and wraps each match in `<b>`, and `ListSearchResult` in `js/ui/search.js` sets its result on the description label with `clutter_text.set_markup`; `clutter_text_set_markup` in `clutter/clutter/pango/clutter-text.c` (Mutter 51.2) parses the markup and keeps the plain text as the actor's text; `src/st/st-label.c` (ellipsize `END`), `src/st/st-theme-node.c` (no `opacity` property), `src/st/st-icon.c` (`icon-size` read with `st_theme_node_get_length`; an icon without a `gicon` has no child), `_st_theme_node_ensure_geometry` in `src/st/st-theme-node.c` (`width` sets `min-width` and `max-width`), and `data/theme/gnome-shell-sass/widgets/_search-entry.scss` and `_drawing.scss` (`%system_entry` with `$always_dark: true`), GNOME Shell tag 51.2. For high contrast: `src/st/st-settings.c` (the `high-contrast` property and its notify on a change of the GSettings key), `_getDefaultStylesheet` and the `notify::high-contrast` handler in `js/ui/main.js`, `_loadExtensionStylesheet` in `js/ui/extensionSystem.js` and `data/theme/gnome-shell-sass/widgets/_search-results.scss`, tag 51.2. For the direction: `st_widget_get_theme_node` in `src/st/st-widget.c` (the `ltr` and `rtl` pseudo class) and `data/theme/gnome-shell-sass/widgets/_popovers.scss`, tag 51.2; the icons, their names and the clear icon set and removed on `text-changed` follow `_onTextChanged` and `reset` in `js/ui/searchController.js`, and `st_entry_allocate`, `_st_entry_set_icon` and `secondary-icon-clicked` are in `src/st/st-entry.c` (tag 51.2); `.search-entry-icon` (16 px, `$base_margin` padding) is in `_search-entry.scss` and `_common.scss` (tag 51.2); `g_desktop_app_info_get_description` returns the `Comment` key (`gio/gdesktopappinfo.c`, GLib tag 2.90.2); the icon names in adwaita-icon-theme 51.0. No specification governs the row layout, the sizes, the icons, the opacity, the `kompas-high-contrast` class, which occurrence is bold or bolding provider results: our own design.

### 5.3 Position

The popup sits horizontally centred in the upper third of the primary monitor, read from `Main.layoutManager.primaryMonitor` (`js/ui/layout.js`, tag 51.2) each time it opens. That property is null when there is no monitor, and then the popup does not open. While it is open, the popup tracker listens to `monitors-changed` on the layout manager and moves the popup. The top edge of the box with the entry sits at one sixth of the monitor height, set as a fixed position because St resets margins from the theme. The entry keeps its position and the results grow downward.

Ground: No specification governs this: our own design.

### 5.4 Shortcut

The shortcut is the GSettings key `kompas-toggle` with the default `['<Super>slash']`. Kompas registers it with `Main.wm.addKeybinding(name, settings, flags, modes, handler)` and the flag `Meta.KeyBindingFlags.IGNORE_AUTOREPEAT`, so holding the key toggles the popup once.

`modes` is `Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP`. The shell blocks a binding unless its modes include the current `Main.actionMode`, so a mode missing from this list blocks the shortcut in that state. `POPUP` is the mode the open popup sets (section 5.5), which lets the same shortcut close it.

The binding name is global to the compositor, so it carries the `kompas-` prefix. `addKeybinding` returns `Meta.KeyBindingAction.NONE` when the name is already registered; Kompas then logs the failure and runs without a shortcut.

Another extension or GNOME itself may already use the keystroke. Mutter accepts two bindings with different names on the same keystroke and reports nothing, so Kompas checks for a clash itself.

GNOME's own shortcuts are the schemas and custom shortcuts listed in section 9.2, compared with the normalising rules of that section (`src/lib/accelerator.ts`). Kompas opens each installed schema once in `enable()`, logs a clash with any of its keys, and checks again on the `changed` signal of each schema, of each custom shortcut and of its own `kompas-toggle` key; a change of the media-keys key `custom-keybindings` reopens the custom shortcuts. Each clash is logged once per `enable()`, as the accelerator, `kompas-toggle` and the holder: the schema id and key, or `custom shortcut` and the last part of its path. The custom shortcut's name and command are never logged, because they are the user's text. The clash matters because Kompas wins it in silence: gnome-settings-daemon grabs its media keys and custom shortcuts through the shell's `GrabAccelerators` D-Bus method, which ends in `meta_display_grab_accelerator`. That function refuses a keystroke that a keybinding already holds, so a custom shortcut set after Kompas has its key never fires. When the grab came first, both sit in Mutter's binding table, and `reload_combos` indexes them in the order of a `g_hash_table_foreach` walk: `index_binding` lets the one indexed last take the keystroke, so which one wins is not defined and can change at any later rebuild. Between two keybindings, such as Kompas and a shell keybinding, the same walk decides, so neither is sure to hold the keystroke. On `enable()` and on each `extension-state-changed` signal of `Main.extensionManager` (through the long-lived tracker), Kompas reads the keybindings of every active extension with the scan of section 9.2 and logs the uuid of an extension that holds the same keystroke, once per uuid. The shell shows no notification; the preferences window shows the clash.

The extension scan is `ExtensionShortcuts` in `src/shortcuts.ts`, and `src/lib/extensions.ts` picks what it reads. The functions that open the schemas and read their values live in `src/shortcut-sources.ts`, which imports only Gio and GLib, so the preferences window (section 9.2) reads the same bindings with the same code; the shell asks them for no labels. Kompas lists the extensions with `getUuids()` and `lookup(uuid)` and keeps each one whose `state` is `ACTIVE` and whose `metadata.json` names a `settings-schema`, skipping its own uuid. It opens that schema the way `getSettings()` does: from the extension's `schemas/` folder with `Gio.SettingsSchemaSource.new_from_directory(path, default, false)` when the folder exists, otherwise from the default source. One extension is one binding, named `extension <uuid>`, that holds the values of all its `as` and `s` keys, so two keys on Kompas's keystroke still give one log line. A schema stays open while its extension is active, and Kompas reads its values at each check. A schema Kompas cannot open (an uncompiled `schemas/` folder, a missing schema) is logged once per `enable()` as `cannot read the settings schema of extension <uuid>`, without the GLib message, because that message carries the extension's path. A normal form spells its modifiers in angle brackets, so a plain string value such as `super+slash` never matches a keystroke with modifiers.

The portal scan is `PortalShortcuts` in `src/shortcuts.ts`, and `src/lib/portal.ts` reads the values. Kompas opens `org.gnome.settings-daemon.global-shortcuts` once in `enable()`, skipped when that schema is not installed, and opens the relocatable settings of each app id in its `applications` key (section 9.2). An app id whose path GSettings would refuse (empty, or giving `//`) is skipped, because the app wrote it. A `changed::applications` signal reopens the app settings, a `changed::shortcuts` signal of an app checks again, and all of them use one tracker that `destroy()` releases. Each shortcut is one binding, named `app <app id> shortcut <shortcut id>`. The shortcut's `description` is never logged, because the app writes it and Kompas cannot tell what it holds; the ids name the shortcut well enough. An entry of the wrong shape is skipped. The clash goes both ways. When Kompas binds first, `meta_display_grab_accelerator` refuses the app's grab, xdg-desktop-portal-gnome still answers the app with success, and the app's shortcut never fires. When the app binds first, adding Kompas's binding rebuilds the keystroke index, and `reload_combos` walks the binding table in hash order, so either of the two may end up with the keystroke.

Ground: the `addKeybinding` signature and `_filterKeybinding` are in `js/ui/windowManager.js` (tag 51.2), and the same file registers the shell's own keybindings with `IGNORE_AUTOREPEAT`. Mutter rejects a name that is already registered (`meta_prefs_add_keybinding`, `src/core/prefs.c`, Mutter 51.2), and `meta_display_grab_accelerator` and `index_binding` in `src/core/keybindings.c` (Mutter 51.2) decide who holds a shared keystroke; `GrabAccelerators` is in `js/ui/shellDBus.js` (tag 51.2). `Main.extensionManager` emits `extension-state-changed` from `_changeExtensionState` and has `getUuids()` and `lookup(uuid)` in `js/ui/extensionSystem.js` (tag 51.2); `ExtensionState.ACTIVE` is 1 in `js/misc/extensionUtils.js` (tag 51.2), and Kompas compares the number because `@girs/gnome-shell` 51.0.1 names the member `ENABLED`; `getSettings()` in `js/extensions/sharedInternals.js` (tag 51.2) chooses the schema source. No specification governs the default key, the clash log or the choice of `as` and `s` keys: our own design.

### 5.5 Opening and closing

The popup closes on Escape, on the shortcut pressed again, and on a click outside it. The popup's root is a reactive actor that covers the primary monitor, and a button press on it outside the visible box closes the popup: Kompas compares the press coordinates with the box's transformed extents, so a press on the entry or the box padding keeps it open. Losing key focus to an actor outside the popup also closes it.

While open, the popup holds a modal grab: `Main.pushModal(root, {actionMode: Shell.ActionMode.POPUP})`. The default action mode `NONE` would block every global keybinding, the toggle shortcut included. `pushModal` returns a `Clutter.Grab`, and Kompas passes it to `Main.popModal(grab)`. `popModal` throws on a grab that is already popped, and `pushModal` pops the grab itself when the actor is destroyed, so Kompas clears its grab field before it pops and pops only when the field is set. `pushModal` focuses the actor it gets, so the entry calls `grab_key_focus()` after the push. Open, close and the grab follow the rules in section 4.4.

Focus: closing without a result restores the previous key focus, which `popModal` and Mutter do after the grab ends. Kompas stores no window to refocus. When a result activates a window, that window gets the focus.

The entry has the shell's own context menu, added with `ShellEntry.addContextMenu(entry, {actionMode: Shell.ActionMode.POPUP})`, the helper the overview's search entry and the run dialog use. In 51.2 that menu holds Copy and Paste. A secondary click on the entry opens it, through a click gesture that the helper adds to the entry in the capture phase. The menu's actor sits in `Main.uiGroup`, outside the popup's root, and `PopupMenu.open()` raises it above its siblings, so it shows above the popup. The menu's `PopupMenuManager` takes a grab of its own with `Main.pushModal(menu.actor, {actionMode})`, which stacks above Kompas's grab and moves the key focus into the menu. Kompas's key focus handler counts a focus inside the open menu as the popup's own, so opening the menu does not close the popup. It also ignores a focus of null while the menu is open: with animations off, as under software rendering, `BoxPointer.close` hides the focused menu at once, before `PopupMenu.close` pops the menu's grab, and `popModal` then returns the focus to the entry. Escape, a click outside the menu or an item closes the menu: the manager pops its grab, and `popModal` returns the key focus to the entry and the action mode to the `POPUP` of Kompas's grab. The menu's grab passes `POPUP` too, so the toggle shortcut still works while the menu is open. `close()` disconnects the focus handler and then closes the menu without animation before it pops its own grab, so the menu's grab, the top one, goes first and no grab is left.

`addContextMenu` connects to the entry's `destroy` signal and destroys the menu there, which removes the menu from its manager and disconnects what the menu connected on the entry. Destroying the popup's root in `disable()` therefore removes the menu too. Kompas names the menu's actor `kompas-entry-menu`, so the leak check of section 13.2 would find it on the stage.

Ground: `pushModal` and `popModal` in `js/ui/main.js` (tag 51.2); the full-monitor reactive actor of `js/ui/modalDialog.js`; Mutter restores the focus queued during a grab (`src/core/display.c`, Mutter 51.2). The menu: `addContextMenu` and `EntryMenu` in `js/ui/shellEntry.js`, `PopupMenu.open()`, `PopupMenu.close()` and `PopupMenuManager._onMenuOpenState` in `js/ui/popupMenu.js`, `BoxPointer.close` in `js/ui/boxpointer.js`, `_easeActor` in `js/ui/environment.js` and `AnimationsSettings` in `js/ui/main.js`, and the callers in `js/ui/searchController.js` and `js/ui/runDialog.js` (tag 51.2). No specification governs the closing behaviour or the focus inside the menu: our own design.

### 5.6 Keyboard and mouse

Up and Down move the selection. Enter runs the default action of the selected result, and Tab, the Menu key or Shift+F10 shows its actions (section 7.1). The list shows at most `max-results` results (section 9.1) and scrolls. A click on a result runs its default action, a secondary click shows its actions, and the scroll wheel scrolls the list. Actions and the preview pane are keyboard-first. F10 without Shift passes through to the shell.

Ground: the HIG's standard navigation keys map "Open context menu for focused location" to Menu and Shift+F10 (<https://developer.gnome.org/hig/guidelines/keyboard.html>), and the action list is Kompas's context menu for a result. Kompas reads Shift from `Clutter.get_current_event()`, as it reads Ctrl (section 7.1). No specification governs the other keys and the mouse: our own design.

### 5.7 Empty state

The setting `empty-state` (section 9.1) controls what the popup shows before you type. It has three values: `recent` (the last 5 picks, section 8.4, the default), `nothing` (only the entry) and `favourites` (the apps pinned in the dash). A query that folds and trims to nothing (section 6.1) counts as no query. `CombinedSource` asks `EmptyStateSource` (`src/sources/empty-state.ts`) for the rows then, and still asks the providers with the empty query, so a provider query for older terms is cancelled. Kompas reads the setting each time the popup shows the empty state, so a change applies the next time it opens, with no signal to connect. An empty state that throws is logged as `empty state failed` and lists nothing (section 4.7).

The dash's apps are the `favorite-apps` key (type `as`) of the `org.gnome.shell` schema. Kompas reads that key with its own `Gio.Settings`, looks each id up with `Shell.AppSystem.lookup_app` and drops ids that return null, as the shell does. An id given twice shows once, as in the shell, which keys its favourites by app id. It also drops an app that `should_show()` hides, as the app search does (section 6.1) and as the shell does: its parental controls manager starts with that check. Kompas leaves out the parental controls filter that follows, because the manager is internal. Favourites show in dash order, all of them, with no cut to `max-results`. Kompas does not import `js/ui/appFavorites.js`, which is internal.

Ground: `reload()` in `js/ui/appFavorites.js` (tag 51.2) reads `favorite-apps` from `global.settings`, the `org.gnome.shell` settings, drops ids that `lookup_app` returns null for or that `shouldShowApp()` refuses, and keys the rest by app id; `shouldShowApp()` in `js/misc/parentalControlsManager.js` (tag 51.2) returns false first when `should_show()` is false. No specification governs the three values or the empty query: our own design.

### 5.8 Translations

Kompas is in English. Every user-visible string goes through gettext with the `gettext-domain` key in `metadata.json`. Strings are marked in adapter modules only: the shell's `gettext`, `ngettext` and `pgettext` find the calling extension from the call stack and throw outside an extension, so the plain modules of section 3.3 return values and the adapters turn them into text. The extension imports the functions from `resource:///org/gnome/shell/extensions/extension.js`, and `prefs.js` from `resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js`. `make pot` extracts the template `po/kompas@sophiedkk.github.io.pot` from the TypeScript sources with xgettext, which reads TypeScript from gettext 0.24 on. A catalogue is `po/<language>.po`, and `make pack` passes `--podir`, so the extensions tool compiles each catalogue with `msgfmt` into `locale/<language>/LC_MESSAGES/` in the zip. The tool resolves `--podir` against the source folder (`dist/`), so the Makefile passes an absolute path. `scripts/checks/pot.fish` fails when the template differs from a fresh extraction, or when a catalogue does not compile or misses a message; CI runs it in the Fedora container, whose gettext reads TypeScript. A Dutch catalogue ships.

Ground: <https://gjs.guide/extensions/development/translations.html>, the `gettext` exports in `js/extensions/extension.js` and `js/extensions/sharedInternals.js`, and `extension_pack_add_locales` in `subprojects/extensions-tool/src/command-pack.c` (tag 51.2).

## 6. Query engine and result sources

### 6.1 Apps

App results come from `Shell.AppSystem` and the apps' `Gio.AppInfo`, which for a desktop file is a `GioUnix.DesktopAppInfo` (the keywords and the generic name come from there). `get_installed()` returns every app without filtering, so the adapter keeps an app only when `appInfo.should_show()` is true. For a desktop file that excludes `NoDisplay=true` and applies `OnlyShowIn` and `NotShowIn` against `XDG_CURRENT_DESKTOP`. A `Hidden=true` file counts as deleted, and `g_app_info_get_all()` omits it. Parental controls are not applied.

Typed text matches the app name, the keywords, the generic name and the program name. The generic name is the desktop file's `GenericName`, such as "Web Browser", from `get_generic_name()`, so "browser" finds a browser that lists no such keyword; an app without one matches on its other fields. The program name comes from the `Exec` command line (`get_commandline()`), split into arguments with the quoting rules of the Desktop Entry Specification, section 7. It is the basename of the first argument, with two wrappers looked through: `env` (its options, with the values of `-u` and `-C`, and its `NAME=value` assignments are skipped; `env -S` gives no program name) and `flatpak run`, where the program is the value of `--command=`. A Flatpak app without `--command=` and a shell (`sh`, `bash`, `dash`, `zsh`, `fish`) have no program name, because `flatpak` or `sh` would match every such app. `get_executable()` is not used: for a Flatpak app it returns `flatpak`, and GIO describes it as meant for debugging or labelling. Matching and ordering are plain TypeScript with no GNOME imports, and they get the filtered list from the adapter.

Ranking: names, keywords, generic names, program names and the query are lowercased and stripped of accents (Unicode NFD without combining marks), and the query is trimmed. An empty query returns nothing. An app ranks by its best match, from first to last: the name starts with the query, a word of the name starts with it, the name contains it, a keyword contains it, the generic name contains it, the program name contains it. The generic name ranks right after the keywords as in GLib's own app search, where `desktop_key_match_category` gives `Keywords` 3 and `GenericName` 4. Apps of the same rank sort by folded name, then by id, so the order is deterministic. The popup shows at most `max-results` results (section 9.1). The adapter activates an app with `Shell.App.activate()`, which launches a stopped app and raises the newest window of a running one, and it rebuilds its list on the `installed-changed` signal of `Shell.AppSystem`.

Ground: `src/shell-app-system.c` (GNOME Shell 51.2) for `get_installed()`, `lookup_app` and `installed-changed`, and `src/shell-app.c` for `shell_app_activate`; `g_desktop_app_info_should_show`, `g_desktop_app_info_get_generic_name` and `desktop_key_match_category` in `gio/gdesktopappinfo.c` (GLib tag 2.90.2); the keys `Name`, `GenericName`, `Keywords`, `NoDisplay`, `Hidden`, `OnlyShowIn` and `NotShowIn` in the Desktop Entry Specification, section 6, and <https://docs.gtk.org/gio/type_func.AppInfo.get_all.html> for `Hidden`, and the field codes in section 7. `--command` in flatpak-run(1) (Flatpak 1.18.6); the options of env(1) (GNU coreutils 9.11); <https://docs.gtk.org/gio/method.AppInfo.get_executable.html> for `get_executable()`. No specification governs the wrapper rules, the matching rules, the ranking apart from the place of the generic name, or skipping parental controls: our own design.

### 6.2 Windows

Open windows are results, so part of a window title, or the name of the app that owns the window, switches to that window. A matching window ranks above the app that owns it. Matching on the app matters for windows whose title names no app, such as a terminal whose title is its prompt. Activating a window on another workspace moves to that workspace.

The adapter lists windows with `global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null)` on each search, so it connects no signal. That call returns the windows of every workspace in most-recently-used order, with minimized windows after the others. As the window switcher does, the adapter replaces an attached dialog with its parent, drops windows with `skip_taskbar` set and drops duplicates. It also drops a window without a title. `Shell.WindowTracker.get_default().get_window_app(window)` gives the owning app, or null for a window the tracker does not know. A window-backed app (one without a desktop file) counts as no app, because its id never appears among the app results, and its name is only the window's `WM_CLASS`. For any other app, `app.get_app_info()` gives the app's `GioUnix.DesktopAppInfo`, which supplies the app name (`get_name()`), keywords (`get_keywords()`) and generic name (`get_generic_name()`) used for matching. The result shows the window title, the app name on its second line (section 5.2) and the app's icon.

A window result has the id `window:` followed by `window.get_id()`. That id ends in digits and a desktop id ends in `.desktop`, so the two kinds never collide.

Typed text matches the window title, the owning app's name, that app's keywords and its generic name, all folded and trimmed as in section 6.1. A window without an app matches on its title only. An empty query returns nothing. A window ranks by its best match, from first to last: the title starts with the query, a word of the title starts with it, the title contains it, the app name contains it, an app keyword contains it, the app's generic name contains it (after the keywords, as for apps in section 6.1). A title match comes first so that part of a title still picks out one window among the windows of an app. Windows of the same rank keep their most-recently-used order, then sort by id.

To activate, Kompas looks the window up again by its id, because it may have closed since the search; a window that is gone is skipped. It then calls `workspace.activate_with_focus(window, time)` when the window is on another workspace and `window.activate(time)` otherwise, with `global.get_current_time()`. `window.activate()` alone switches workspaces only for a non-zero time; for time 0 Mutter marks a window on another workspace as demanding attention and stops there. The explicit call switches for any time. Kompas calls these Meta methods itself; `Main.activateWindow` does the same but also hides the overview. Close is `window.delete(time)`.

Ground: `activateWindow` in `js/ui/main.js` and `getWindows` in `js/ui/altTab.js` (tag 51.2); `meta_display_get_tab_list` in `src/core/display.c` (Mutter 51.2) for the order and the null workspace; `meta_window_activate_full`, `meta_window_get_title` and `meta_window_get_workspace` in `src/core/window.c` (Mutter 51.2), the last two of which can return NULL; `shell_window_tracker_get_window_app` in `src/shell-window-tracker.c`, and in `src/shell-app.c` (tag 51.2) the `window:` ids of window-backed apps, `shell_app_get_name` (the `WM_CLASS` for a window-backed app) and `shell_app_get_app_info` (NULL only for a window-backed app); the keys `Name` and `Keywords` in the Desktop Entry Specification, section 6. No specification governs matching on the app, the ranking rule or the result id: our own design.

### 6.3 Search providers

Kompas has its own D-Bus client for `org.gnome.Shell.SearchProvider2`. It does not import GNOME Shell's `js/ui/remoteSearch.js`, because internal modules can change between releases without notice.

The client works in four steps:

1. **Discover:** read every file in the `gnome-shell/search-providers` folder of each directory that `GLib.get_system_data_dirs()` returns, and keep the files that have the group `Shell Search Provider`. The user data directory is not scanned, so a provider installed under `~/.local/share` is not found, as in the shell. The group has the keys `DesktopId`, `BusName`, `ObjectPath`, and optionally `Version` (default 1), `AutoStart` and `DefaultDisabled`. Kompas skips a provider when `GioUnix.DesktopAppInfo.new(DesktopId)` returns null or its `should_show()` is false, and skips a second provider with an `ObjectPath` already seen, so the first data directory wins. It uses version 2 providers only; every provider installed on a stock Fedora 45 GNOME declares `Version=2`, so none is lost. Files are read in name order within a folder. Kompas holds no proxy: each call goes through `Gio.DBus.session.call`, the shell's own session connection. A provider with `AutoStart=false` is called with `Gio.DBusCallFlags.NO_AUTO_START`, as the shell's `DO_NOT_AUTO_START` proxy flag does, and the bus's `NameHasNoOwner` or `ServiceUnknown` answer for such a provider that is not running is dropped without a log line; any other provider starts on the first call. Providers are discovered on the first search after the popup opens and kept until it closes, so a settings change applies from the next open.
2. **Filter and order:** honour the `org.gnome.desktop.search-providers` settings. `disable-external` turns all external providers off. A provider is on unless its desktop id is in `disabled`, and a provider with `DefaultDisabled=true` is on only when its desktop id is in `enabled`. Providers listed in `sort-order` come first, in that order, and the rest follow, sorted by app name with `GLib.utf8_collate`.
3. **Query:** call `GetInitialResultSet` for the first query and `GetSubsearchResultSet` when the new terms refine the previous ones: the terms joined with spaces start with the previous terms joined the same way, and the provider returned results for those. Then call `GetResultMetas` for the ids to show: at most 5 per provider, the overview's `MAX_LIST_SEARCH_RESULTS_ROWS`. An id that starts with `special:` is shown and activated like any other; the shell keeps such ids outside its cut, and Kompas keeps them within the 5, after the regular ids. A meta without the required `id` or `name` is dropped. The result shows the meta's `name`, its `description` as line 2 (section 5.2), and the icon from `icon` (a serialized `GIcon`) or `gicon` (a `GIcon` string), or else the provider's app icon; the deprecated `icon-data` is not read. The result id is `provider:`, the provider's desktop id, `:` and the provider's own id, so it never equals an app or window id.
4. **Activate:** call `ActivateResult(identifier, terms, timestamp)` for the chosen result, with `global.get_current_time()`, then copy the meta's `clipboardText`, if any, to the clipboard as the shell does. Kompas does not call `LaunchSearch`, which opens the provider's app on the terms. Ctrl changes nothing on a provider result.

A slow provider does not block the others. Kompas shows the results that have arrived and adds the rest as they come in (section 8.1). A cancelled call is dropped without a log line. A failed call logs the provider's desktop id, the method and the D-Bus error name or the GLib domain and code, never the error message, which a provider may build from the typed terms.

Kompas calls providers 150 ms after the last keystroke, and a new query cancels the calls of the previous one through a `Gio.Cancellable`. The shell also waits 150 ms, but it does not restart the wait on each keystroke; restarting it is our own design, so a fast typist sends one query. The delay is a GLib source, released on close and on `disable()` (section 4.2). Each call has a 5 second timeout. The shell sets no call timeout, so it waits the GDBus default of about 25 seconds; Kompas gives up sooner so a hung provider does not keep a call open long after the popup closed.

Ground: the interface and its five methods (`GetInitialResultSet`, `GetSubsearchResultSet`, `GetResultMetas`, `ActivateResult` and `LaunchSearch`) are defined in `data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml` (tag 51.2). The file keys, the desktop-file check, the duplicate rule, the proxy flags, the settings keys and the sort rule are in `js/ui/remoteSearch.js` (tag 51.2), which Kompas reads as a reference and does not import. The directory scan matches `collectFromDatadirs('search-providers', false)` in that file and `js/misc/fileUtils.js`. The key-file reading follows `g_key_file_parse_line` and `g_key_file_parse_value_as_boolean` in `glib/gkeyfile.c` (GLib tag 2.90.2). `createIcon`, `filterResults` and the `special:` ids are in `js/ui/remoteSearch.js`, and `MAX_LIST_SEARCH_RESULTS_ROWS` and `SearchResult.activate` (clipboard text) in `js/ui/search.js` (tag 51.2). The bus errors are in the D-Bus specification, section "Message Bus Messages". The subsearch test, the 150 ms delay and the cancellation are in `js/ui/search.js` (tag 51.2); the default timeout is <https://docs.gtk.org/gio/property.DBusProxy.g-default-timeout.html>. Using version 2 providers only is our own design, and so are the non-blocking merge, the restarted delay, the place of `special:` ids and the result id.

## 7. Actions

### 7.1 Default and other actions

Enter runs the default action of the selected result. Tab, the Menu key or Shift+F10 shows all its actions.

| Result | Default | Other actions |
| --- | --- | --- |
| App | Open | New Window, Quit (only while the app runs) |
| Window | Switch | Close (only when the window can close) |
| Files result | Open | Show in Files, Copy Path |
| Provider result with `clipboardText` (Characters, Calculator) | Paste back | Copy |
| Any other provider result | Open | none |

The labels use header capitalization, which the HIG asks for menu items (<https://developer.gnome.org/hig/guidelines/writing-style.html>) and the shell's app menu uses (`_('New Window')` in `js/ui/appMenu.js`, tag 51.2).

`actionsFor` in `src/lib/actions.ts` picks the actions from facts the adapters read from the shell, and `chosenAction` picks the one Enter or a click runs.

**The action list.** Tab, Menu or Shift+F10 replaces the result list in place with the selected result's actions. The selected result stays as the first row, a header that cannot be selected, so you see what you act on; below it is one row per action, default first, and the default is selected. Up and Down move, Enter or a click runs the action, Escape, Tab, Menu or Shift+F10 returns to the results with the same result selected, and typing returns to the results and searches as usual. A secondary click on a result row opens the same list for that row. A result with a single action, such as an ordinary provider result, still opens a list with that one row, so Tab behaves the same on every result. Late provider results (section 8.1) do not change the action list; the results show them when you return. The list uses Kompas's own rows inside the popup, and no `PopupMenu`, which would bring its own grab inside Kompas's modal grab (section 5.5). The key handler sets the mode before it swaps the rows, and the rows hold no key focus, so the swap cannot re-enter the handler; a secondary click swaps them from an idle callback, so the row that emitted `clicked` is not destroyed inside its own handler, and closing the popup removes that callback (section 4.4). Typing removes it too. When the callback runs with the action list already shown or the clicked result no longer listed, it shows nothing and logs `secondary click dropped` with that reason (`droppedSecondaryClick`). The key rules live in `onListKey` in `src/lib/action-list.ts`, where Menu and Shift+F10 arrive as one key, `menu`, that acts as Tab does. Menu and Shift+F10 follow the HIG's context-menu keys (<https://developer.gnome.org/hig/guidelines/keyboard.html>, section 5.6). No specification governs the look or the other keys of the action list: our own design.

**App and window actions.** Quit calls `app.request_quit()`, as the Quit item of the dash's app menu does. That call activates the app's exported `app.quit` action when it has one, and otherwise deletes every window that `can_close()`; it returns false for an app that does not run, and the menu shows Quit only while the app state is `RUNNING`, so Kompas offers it only then. Close calls `window.delete(global.get_current_time())`, as the overview's close button does; the window menu offers Close only when `can_close()` is true, and Kompas does the same. Quit and Close do not count as a pick for the history (section 8.2), because they end the thing you picked; every other action does (`recordsPick`).

A Files result is a result of the provider whose `DesktopId` is `org.gnome.Nautilus.desktop`. Its two other actions depend on Nautilus using a URI as the result id. The interface promises nothing about ids: they "may be chosen freely by the provider" (`org.gnome.ShellSearchProvider2.xml`, GNOME Shell tag 51.2). Nautilus 51.2 returns the hit's URI for every result (`search_finished_cb` in `src/nautilus-shell-search-provider.c`). That is nearly always `file://`, but `trash:///`, the URI of a bookmark (which can be remote, such as `sftp://`) and the default location of a mount can appear too (`search_add_volumes_and_bookmarks`). Kompas offers the actions only when `GLib.Uri.peek_scheme(id)` finds a scheme, so a provider that changes its id format loses the two actions and keeps Open.

- **Show in Files** calls `ShowItems([id], "")` on `org.freedesktop.FileManager1` at `/org/freedesktop/FileManager1`, which Nautilus implements and D-Bus activates. It takes URIs and opens the parent folder with the file selected, so it works for every URI form above. When the call fails, Kompas logs the D-Bus error name and runs Open (`ActivateResult`) instead.
- **Copy Path** is offered only when `Gio.File.new_for_uri(id).get_path()` returns a path; for `trash:///` and most remote URIs it returns null, and the action is hidden.

Open calls `ActivateResult`, which in Nautilus launches the file with its default app and opens the location in Nautilus when that fails (`handle_activate_result` and `show_uri_callback`).

Ctrl+Enter, or a click with Ctrl held, opens a new window of the selected app. Kompas follows the dash here (`AppIcon.activate` in `js/ui/appDisplay.js`, tag 51.2): it reads Ctrl from `Clutter.get_current_event()`, and it calls `app.open_new_window(-1)`, where -1 means the default workspace, only when the app is running and `app.can_open_new_window()` is true; otherwise it calls `app.activate()`, which also starts a stopped app. `can_open_new_window()` is false for an app whose desktop file sets `SingleMainWindow=true` and for a unique GTK application without a `new-window` action, so Ctrl+Enter raises such an app as Enter does. `open_new_window()` uses the desktop file's `new-window` action, then the app's exported `app.new-window` action, and otherwise launches the app again. On a window result Ctrl changes nothing. The Tab actions keep "New Window" as well.

Opening an app, or running any action, closes the popup. Activating a result also hides the overview when it is open, as `Main.activateWindow` does (`js/ui/main.js`, tag 51.2); `Main.overview.hide()` returns at once when the overview is not shown, and it touches no overview actor (section 5.1).

Ground: `AppMenu` (`_updateQuitItem` and its Quit action) in `js/ui/appMenu.js`, `shell_app_request_quit` in `src/shell-app.c`, the Close item in `js/ui/windowMenu.js` and the close button in `js/ui/windowPreview.js` (tag 51.2). For Files results, `src/nautilus-shell-search-provider.c`, `data/freedesktop-dbus-interfaces.xml`, `src/nautilus-freedesktop-dbus.h` and `src/nautilus-freedesktop-dbus.c` (`skeleton_handle_show_items_cb`) in Nautilus tag 51.2; <https://docs.gtk.org/glib/type_func.Uri.peek_scheme.html>, <https://docs.gtk.org/gio/type_func.File.new_for_uri.html> and <https://docs.gtk.org/gio/method.File.get_path.html>. `shell_app_open_new_window` and `shell_app_can_open_new_window` in `src/shell-app.c` (tag 51.2); `clutter_get_current_event` in `clutter/clutter/clutter-event.c` (Mutter 51.2), which returns NULL outside event handling; `SingleMainWindow` in the Desktop Entry Specification 1.5, section 6. No specification governs the keys or the actions per result: our own design. App actions follow the `Actions` key of the Desktop Entry Specification, section 11 (additional applications actions), where an app declares them.

### 7.2 Paste back

Paste back is built: `PasteBack` in `src/paste-back.ts` runs it, and the plain module `src/lib/paste.ts` holds the terminal rule, the key steps, the order of sends and waits, and the log lines, with Vitest tests.

A provider result whose metadata has a non-empty `clipboardText` (Calculator and Characters give one) pastes that text into the window that had focus before the popup opened. Paste back is the default action of such a result, and Copy is its other action (section 7.1). Calculator's "Open in Calculator" result has no `clipboardText` and keeps Open.

Paste back does not call `ActivateResult`. In both apps that call only copies and shows a "copied" notification: Calculator copies the result itself, and Characters relies on the caller copying `clipboardText`. Kompas puts the text on the clipboard itself, so the call would add a second clipboard write and a notification for a text that already appears in place. Copy follows the shell instead, `ActivateResult` first, then the `clipboardText` copy, so the app's own "copied" notification confirms it.

The sequence:

1. When the popup opens, Kompas stores `global.display.focus_window` and creates its virtual keyboard with `create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE)` on `global.stage.context.get_backend().get_default_seat()`, as the on-screen keyboard does.
2. On Enter or a click it closes the popup, which pops the modal grab. The paste takes the stored window and device first, so closing does not dispose them.
3. It sets the clipboard with `St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text)`. The order of clipboard and close does not matter; the prototype passed both ways, 5 of 5 in each target, and Kompas closes first because every action runs after the close (section 5.5). Only the keys must come after the clipboard.
4. It waits until `focus_window` is the stored window, on `notify::focus-window` with a limit of 250 ms. The prototype measured 0 ms in more than 60 runs: `pushModal` grabs the stage and moves only the stage key focus, so Mutter's focus window never leaves the previous window. The wait guards against a window that lost focus in the meantime.
5. It sends the paste keys with `notify_keyval`, the time in microseconds, and waits after each modifier until the seat state shows it (`global.get_pointer()[2]`): press Ctrl and wait for `CONTROL_MASK`; for a terminal, press Shift and wait for `SHIFT_MASK`; press and release `v`; release Shift and wait until it clears; release Ctrl and wait until it clears. Each wait has a limit of 250 ms. The seat state has no signal, so Kompas polls it every 10 ms. When a wait runs out, Kompas releases every key it still holds down, without waiting, and sends nothing more, so no virtual key stays pressed. The keystroke is Ctrl+Shift+V when the focus window's app lists `TerminalEmulator` in its desktop file's `Categories`, otherwise Ctrl+V. The prototype measured Ctrl+V in a GTK 4 entry and Ctrl+Shift+V in Ptyxis at 5 of 5 each. Ctrl+V in Ptyxis delivers only the byte 0x16, and Ctrl+Shift+V in the GTK entry delivers nothing. Kompas sends the lowercase keysym `v`: a keysym on a higher shift level makes Mutter press Shift itself after the key (`apply_level_modifiers_in_impl`).
6. Once Ctrl has cleared, Kompas disposes the device. When the popup closes without a paste, the device sent nothing and is disposed at once. When a wait in step 5 runs out, for example because you hold Ctrl yourself, Kompas keeps the device and disposes it in `disable()`. When `disable()` runs while a paste is still sending, Kompas drops that device without disposing it, because a key event of it may still be queued; its object is freed later by the garbage collector.

Kompas disposes the device only after the seat state shows its last key, because disposing earlier crashes the shell. `meta_virtual_input_device_native_dispose` clears the device's input-thread state at once, and a key event still queued on Mutter's input thread then reads that null state (`notify_keyval_in_impl`, SIGSEGV). In a test that pasted Ctrl+Shift+V 1000 times, disposing right after the keys or in an idle callback crashed the shell within the first 50 pastes. Waiting for each modifier as in step 5 passed all 1000. A main loop idle callback does not wait for the input thread.

Kompas pastes only when the seat had a keyboard of its own when the popup opened, so step 1 also notes whether `list_devices()` held a `KEYBOARD_DEVICE` before Kompas created its own. Mutter gives the Wayland seat its keyboard capability only while a keyboard device exists, and the client binds `wl_keyboard` asynchronously after the capability appears. On a seat with no other keyboard, keys from a device created just before the paste were lost in 2 of 3 prototype runs, even when Kompas waited for `device-added`, and creating the device when the popup opens did not close the race either: with the popup open for about 150 ms, a paste was lost in 1 of 10 harness runs. Kompas cannot see from the shell whether a client has bound its keyboard, so on such a seat it sends no keys. The case is rare: you typed the query, with a physical keyboard or with the on-screen keyboard, which has a device of its own.

Fallback: when the focus window does not come back within the limit, no window had the focus when the popup opened, the seat had no keyboard of its own, or the device cannot be created, Kompas sends no keys. The text stays on the clipboard, so you can paste it yourself, and Kompas logs the reason without the text. Kompas cannot tell whether an app acted on the keys, so it cannot detect a paste that an app ignored.

**The fallback message.** On each of these four fallbacks Kompas shows one on-screen message on the primary monitor, where the popup was: the shell's OSD with the `edit-copy-symbolic` icon and the label "Copied to clipboard", never the copied text. It calls `Main.osdWindowManager.showOne(primaryIndex, icon, label)`; with no level the OSD hides its level bar, and it hides itself after 1.5 s. The OSD windows belong to the shell, so `disable()` has nothing of Kompas to remove; a paste that `disable()` interrupts shows nothing. A successful paste and a plain Copy show nothing, because the HIG asks not to interrupt or distract you unnecessarily, and neither does a paste that a modifier wait stopped (step 5), which is not one of the four fallbacks. `showsCopiedMessage` in `src/lib/paste.ts` makes the choice, and the adapter in `src/paste-back.ts` holds the translated label.

Paste back fits the review guidelines' rules on clipboard access. It runs only on Enter or a click on a result you chose in Kompas's own popup, which is explicit user interaction, and it ships no keyboard shortcut for clipboard data: Enter is a key of the popup, not a global shortcut. Kompas shares the clipboard with no third party. The guidelines require an extension that accesses the clipboard to say so in its description, so `metadata.json` says that Kompas copies and pastes the results you choose.

Ground: `SearchResult.activate()` in `js/ui/search.js` and `activateResult` in `js/ui/remoteSearch.js` (GNOME Shell tag 51.2) call `ActivateResult` without waiting and then copy `clipboardText`; `pushModal` and `popModal` in `js/ui/main.js` and the virtual device in `js/ui/keyboard.js` (tag 51.2); `get_result_metas` and `activate_result` in `search-provider/search-provider.vala` (gnome-calculator tag 51.1); `GetResultMetas` and `ActivateResult` in `src/searchProvider.js` (gnome-characters tag 51.0); `lookup_device_capabilities` in `src/wayland/meta-wayland-seat.c` (Mutter 51.2); `meta_virtual_input_device_native_dispose`, `notify_keyval_in_impl` and `apply_level_modifiers_in_impl` in `src/backends/native/meta-virtual-input-device-native.c` (Mutter 51.2); `OsdWindow` and `OsdWindowManager` in `js/ui/osdWindow.js` and `osdWindowManager` in `_initializeUI` of `js/ui/main.js` (tag 51.2); "Don’t interrupt or distract them unnecessarily" in the HIG design principles (<https://developer.gnome.org/hig/principles.html>); the `TerminalEmulator` category in the Desktop Menu Specification's additional category registry (<https://specifications.freedesktop.org/menu/latest/additional-category-registry.html>); "Clipboard Access must be declared" in <https://gjs.guide/extensions/review-guidelines/review-guidelines.html>. The measurements are the checks `paste-gtk-entry`, `paste-terminal` and `paste-terminal-ctrl-v`, and the seat without a keyboard of its own by `paste-no-seat-keyboard` (section 13.2); `paste-fallback` and `paste-no-seat-keyboard` check the fallback message, and `paste-gtk-entry`, `paste-terminal` and `provider-copy` check that none shows. No specification governs the sequence, the 250 ms limits, the terminal rule, skipping `ActivateResult`, or the icon and monitor of the fallback message: our own design.

### 7.3 Provider results

The action runner calls `ActivateResult` for a provider result (section 6.3). When a provider result carries `clipboardText` in its meta, Kompas copies that text after the call, as the shell does in `SearchResult.activate()` (`js/ui/search.js`, tag 51.2). Kompas does so in its own runner and leaves the shell's class alone. Of the actions in section 7.1, Open and Copy make this call; Paste back skips it (section 7.2), Copy Path makes no D-Bus call, and Show in Files calls `ActivateResult` only when `ShowItems` fails. `clipboardText` is a shell convention: the interface XML documents only the meta keys `id`, `name`, `icon`, `gicon`, `icon-data` and `description`, so a provider may leave it out.

Ground: `SearchResult.activate()` in `js/ui/search.js` and `getResultMetas` in `js/ui/remoteSearch.js` (tag 51.2); `data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml` for the documented keys.

## 8. Ranking and pick history

### 8.1 Ranking

Results appear in groups: apps first in their order from section 6.1, each matching window next to the app that owns it (section 6.2), then the results of each provider as one group, in provider order from section 6.3 and in the order the provider returned them. Apps and windows together take up to `max-results` rows, and each provider group up to 5 more, so the list scrolls when providers answer.

Provider groups arrive after the apps and windows. Each arrival rebuilds the list for the same query from the first result that changed: rows before it keep their actors, so a click under way on an app or window row is not lost. It keeps the selected result selected when it is still listed (else the first row), and keeps the scroll position, so a late group does not move the selection away under the keyboard. A group for older terms never reaches the list.

Windows are placed by one rule. For each app result in order, the matching windows of that app come first, in their order from section 6.2, and then the app. So a matching window ranks above the app that owns it. Windows whose app is not among the app results, and windows without an app, follow after all apps in their order from section 6.2. The placed list is then cut to `max-results`, so many windows of one app can push apps after it off the list.

The pick history only promotes. Within a group, results with a history score come first, highest score first, and the rest keep their order. A history entry applies when its stored prefix starts with the typed query, after both are folded as in section 6.1. A result's score is the sum of the scores (section 8.3) of every entry for it that applies. A result you picked more often for the same typed prefix ranks higher, and so does a result you picked more recently.

Apps and windows form one group, so a picked window can rise above other apps and above its own app. History promotes that group before the cut to `max-results`: Kompas asks the app and window sources for every match, places the windows, promotes, and then cuts, so a picked result can rise from beyond the last row. Each provider's results form a group of their own, told apart by the provider's desktop id in the result id (section 6.3), and a provider group is promoted after each arrival, so provider groups keep their provider order. Activating a result records a pick under the query that listed it.

Ground: No specification governs the groups, the window placement (windows without a listed app included), the history promotion, the summed score or promoting before the cut: our own design.

### 8.2 Pick history file

History is one JSON file in Kompas's own folder under the user data directory that `GLib.get_user_data_dir()` returns: `$XDG_DATA_HOME`, or `~/.local/share` when that is unset. Each entry stores the typed prefix, the chosen result id, a pick count and the time of the last pick. Kompas stores no other typed text. The shell gives an extension no data folder of its own (`ExtensionBase` in `js/extensions/sharedInternals.js`, tag 51.2, offers `uuid`, `dir`, `path`, `getSettings` and `initTranslations`), so Kompas builds the path itself.

The file is `kompas/history.json` in that directory, a JSON object `{"version": 1, "entries": [...]}`. Each entry has exactly the fields `prefix` (the query, folded and trimmed as in section 6.1), `id`, `count` (an integer of at least 1) and `lastPick` (milliseconds since the Unix epoch). Two entries with the same prefix and id are added up. The file holds at most 500 entries; when a pick would exceed that, the entries with the lowest score (section 8.3) are dropped.

`enable()` reads the file with `Gio.File.load_contents_async`. A pick made before the read finishes counts in memory and is added to the loaded entries. Kompas writes the file after each pick with `Gio.File.replace_contents_bytes_async`, which replaces a local file atomically and holds its bytes until it is done; `replace_contents_async` does not copy its buffer, which a JavaScript caller cannot keep alive. The write passes `G_FILE_CREATE_PRIVATE`, so a new file is readable by the user only, and it creates the `kompas` folder first when it is missing. One write runs at a time: picks made during a write are saved by one more write after it. `disable()` cancels the read and any pending write through one `Gio.Cancellable`, which leaves the old file in place.

When the file is missing, Kompas starts with an empty history and creates the file on the first pick. When the file cannot be read (permissions or an I/O error), Kompas runs with an empty history in memory, logs one warning with the GLib error domain and code, and never writes over the file. When the file parses badly, has an unknown version or holds an entry of the wrong shape, Kompas moves it once to `history.json.corrupt`, starts with an empty history and logs one error without the file's contents (section 4.6). The move deletes an older `history.json.corrupt` first, because `Gio.File.set_display_name_async` refuses an existing target. When the move fails, Kompas runs read-only as for an unreadable file. A failed write logs one warning with the error domain and code and keeps the picks in memory; the next pick tries again. No log line names the file's path, a prefix or the file's contents.

Ground: <https://specifications.freedesktop.org/basedir/0.8/> for `XDG_DATA_HOME`; `GLib.get_user_data_dir()` as the shell uses it in `js/misc/fileUtils.js` (tag 51.2); `g_file_replace`, `g_file_replace_contents_async` and `g_file_replace_contents_bytes_async` in `gio/gfile.c` (GLib tag 2.90.2) for the atomic replace, the private flag and the buffer; `G_FILE_CREATE_PRIVATE` in `gio/gioenums.h`; `g_local_file_set_display_name` in `gio/glocalfile.c` (GLib tag 2.90.2) for the refused target. No specification governs the file format, the cap, the merge of early picks, the retry or the recovery: our own design.

### 8.3 Decay

Older picks count for less, so an old habit fades out over a few weeks. An entry's score is `count × 0.5^(age / 14 days)`, where the age is the time since its last pick: a pick from 4 weeks ago weighs a quarter and one from 8 weeks ago about 6 percent. The ranking code is plain TypeScript with unit tests.

Ground: No specification governs this: our own design.

### 8.4 Recent picks

The empty state `recent` (section 5.7) reads the five most recent picks from the same file, merged by result id, so a result picked under several prefixes shows once. It shows apps, and windows that are still open. A provider result is left out: its id is only valid for `GetResultMetas` when a result set returned it (`org.gnome.ShellSearchProvider2.xml`), and storing its name would put more user data on disk. Provider picks still count in ranking. Kompas walks the picks newest first, skips provider ids, resolves each remaining id to an open window or an app (section 5.7) and drops the ones that no longer resolve, until it has five; `src/lib/empty-state.ts` holds that filter.

A pick from the empty state is recorded under the empty prefix. That entry moves the result up the recent picks and never applies to a typed query, because a stored prefix applies only when it starts with the folded query (section 8.1) and no non-empty query is a prefix of the empty string.

Ground: No specification governs this: our own design.

## 9. Settings

### 9.1 Keys

The schema `org.gnome.shell.extensions.kompas` has the path `/org/gnome/shell/extensions/kompas/` and lives in `schemas/org.gnome.shell.extensions.kompas.gschema.xml`. It holds three keys:

| Key | Type | Default | Values |
| --- | --- | --- | --- |
| `kompas-toggle` | `as` | `['<Super>slash']` | one accelerator |
| `empty-state` | enum | `'recent'` | `recent`, `nothing`, `favourites` (section 5.7) |
| `max-results` | `u` | `8` | 1 to 20 |

All three keys are built. `max-results` carries a schema `<range>`, so GSettings refuses a value outside it. `CombinedSource` reads `max-results` on each search (section 8.1), so a change needs no signal. `empty-state` is a schema `<enum>` (`org.gnome.shell.extensions.kompas.EmptyState`), so GSettings rejects any other value; the code still narrows the string it reads and falls back to `recent` for a value it does not know. Mutter requires a keybinding key to be a string array, and a key missing from the schema aborts the shell, so the schema and the code use one constant for each name: `TOGGLE_KEY` and `MAX_RESULTS_KEY` in `src/lib/settings.ts` and `EMPTY_STATE_KEY` in `src/lib/empty-state.ts`, shared by the extension and the preferences window. The settings are read with `Extension.getSettings()`, which loads the schema from the extension's `schemas/` folder.

A value stored for a key that has left the schema, such as an earlier `popup-scale`, stays in the backend and does nothing. GSettings reads a key only at the path of a key the schema has (`g_settings_read_from_backend` in `gio/gsettings.c`, GLib 2.90.2), and it drops a change notification for a key the schema lacks (`settings_backend_changed` and `settings_backend_keys_changed`, same file). The keyfile backend reads one path at a time as well (`get_from_keyfile` in `gio/gkeyfilesettingsbackend.c`, same tag). With GLib 2.90.2 and the keyfile backend, `gsettings list-recursively` and `gsettings set` on the schema without the key run without a warning while the file still holds the old value.

Ground: `getSettings()` reads the schema id from `settings-schema` in `metadata.json` (`js/extensions/sharedInternals.js`, tag 51.2); `meta_display_add_keybinding` in `src/core/keybindings.c` (Mutter 51.2) requires the string array; the schema id, path and file name follow <https://gjs.guide/extensions/review-guidelines/review-guidelines.html> and <https://gjs.guide/extensions/development/preferences.html>; the `<range>` element is in the GSettings schema format (<https://docs.gtk.org/gio/class.Settings.html>). No specification governs the range: our own design.

### 9.2 Preferences window

The preferences window is built. `prefs.js` (`src/prefs.ts`) fills the libadwaita window that GNOME Shell's preferences host creates: the host is an `Adw.PreferencesWindow` and calls `fillPreferencesWindow(window)` on the extension's `ExtensionPreferences` subclass, and it shows the window only after that call returns. One page holds two groups: the shortcut, and the results (the empty state as an `Adw.ComboRow` and `max-results` as an `Adw.SpinRow` from 1 to 20). The spin row is bound to its key with `Gio.Settings.bind()`; the combo row writes the enum nick and follows `changed::empty-state`. When GNOME, another extension or an app's portal shortcut already uses the chosen key, the shortcut row says so in its subtitle.

Preferences run in a separate process without the shell's code, and must not import Clutter, Meta, St or Shell, so the conflict check reads GSettings and D-Bus only. `src/prefs.ts` imports Adw, Gdk, Gio and Gtk, and the modules it imports (`src/prefs-bindings.ts`, `src/shortcut-sources.ts` and the plain modules of `src/lib/`) import Gio and GLib at most.

libadwaita has no widget that captures a shortcut (`Adw.ShortcutLabel` only shows one), so activating the shortcut row opens an `Adw.Dialog` with a `Gtk.EventControllerKey` in the capture phase. Each press is read the way gnome-control-center's shortcut editor reads it: Shift counts as a modifier, the key is the one the keycode gives without the modifiers held (`Gdk.Display.translate_key`), lowercased, with `ISO_Left_Tab` read as `Tab`, and Caps Lock is dropped. `src/prefs.ts` makes only the GTK and GDK calls; the plain functions of `src/lib/capture.ts` pick the modifier bits, the unmodified key and the Tab rule, and `decideCapture` then decides: a modifier key alone waits, a bare Escape cancels, a bare BackSpace removes the shortcut (an empty `kompas-toggle`), a press that `Gtk.accelerator_valid()` refuses (Tab under a modifier excepted) or that the normaliser cannot read is refused, and so is a letter or digit with no modifier or Shift alone, or a bare space, because such a key would stop that character from being typed anywhere. Any other press is saved as `[Gtk.accelerator_name()]` and closes the dialog. While the dialog is mapped, the window asks for `Gdk.Toplevel.inhibit_system_shortcuts()`, so a keystroke that GNOME Shell would act on reaches the dialog and its clash can show; the shell may ask the user first (`js/ui/inhibitShortcutsDialog.js`). The dialog restores the shortcuts when it closes.

The conflict check compares the chosen key with three sets of bindings, read only:

1. **GNOME:** the keys of `org.gnome.desktop.wm.keybindings`, `org.gnome.mutter.keybindings`, `org.gnome.mutter.wayland.keybindings`, `org.gnome.shell.keybindings` and `org.gnome.settings-daemon.plugins.media-keys`, plus the custom shortcuts at the paths in the media-keys key `custom-keybindings` (relocatable schema `org.gnome.settings-daemon.plugins.media-keys.custom-keybinding`, key `binding`). A schema is opened only when `Gio.SettingsSchemaSource.get_default().lookup(id, true)` finds it, because settings-daemon may be missing.
2. **Other extensions:** each active extension other than Kompas (state `ACTIVE`, which an enabled extension that failed to load does not reach), from `ListExtensions()` on `org.gnome.Shell.Extensions` at `/org/gnome/Shell`. Kompas loads the schema named in the entry's `settings-schema` from its `schemas/` folder with `Gio.SettingsSchemaSource.new_from_directory()`, or from `Gio.SettingsSchemaSource.get_default()` when the extension has no `schemas/` folder (a system-wide install), as `getSettings()` does, and reads its `as` and `s` keys. This is a heuristic: a key that holds an accelerator string is not always a keybinding.
3. **Apps' portal shortcuts:** the shortcuts the user approved for an app that asked for them through the `org.freedesktop.portal.GlobalShortcuts` portal. xdg-desktop-portal-gnome shows gnome-control-center's approval dialog and then grabs the keys through the shell's `GrabAccelerators`. gnome-control-center stores the result in GSettings: the key `applications` (`as`) of `org.gnome.settings-daemon.global-shortcuts` lists the app ids, and each app has the relocatable schema `org.gnome.settings-daemon.global-shortcuts.application` at `/org/gnome/settings-daemon/global-shortcuts/<app id>/`, whose key `shortcuts` (`a(sa{sv})`) holds one `(shortcut id, {"description": s, "shortcuts": as})` entry per shortcut. The accelerators are written by `gtk_accelerator_name_with_keycode()`, which spells the modifiers `<Shift>`, `<Control>`, `<Alt>`, `<Meta>`, `<Super>` and `<Hyper>` and the key as its lowercase keyval name, or as a `0x` keycode when there is no keyval; the normalising rules below read all of these. The schemas are opened only when `lookup(id, true)` finds them. These are the shortcuts the user approved, not the live grabs: the portal's `ListShortcuts` answers only the app that owns the session, and the shell serves `GrabAccelerators` only to senders on its allow-list. The schemas belong to settings-daemon and gnome-control-center and are not a documented interface, so a later GNOME may move them.

Both sides are compared after normalising them in a plain TypeScript module with no GNOME imports, so the shell's log check (section 5.4) uses the same rules: modifier aliases merge (`<Super>` and `<Mod4>`, `<Primary>`, `<Control>` and `<Ctrl>`), modifiers compare as a set, and a single-letter key compares in lowercase. On a clash the shortcut row shows `Also used by:` and the other binding's schema summary (`Gio.SettingsSchemaKey.get_summary()`), the name the user gave a custom shortcut, the other extension's name or the app id of a portal shortcut. The portal shortcut's description stays out, because the app wrote it. A key without a summary shows its schema id and key. The shell's check lists extensions with `Main.extensionManager.getUuids()` and `lookup(uuid)` instead of D-Bus.

The window runs the check when it opens and on each `changed::kompas-toggle`, and a newer check discards the result of an older one. It opens the schemas afresh for each check and listens to no other schema, so a change elsewhere shows the next time the shortcut changes or the window opens. `findClashLabels` in `src/lib/shortcut-check.ts` reads the three sets: a set that fails, such as a `ListExtensions()` call that the shell does not answer within 5 seconds, is logged as `<set> failed` with the error name and top stack frame and counts as empty, so the other two sets still show their clashes. `ListExtensions()` returns the `state` of each extension as a `d`, and the window keeps the entries in state `ACTIVE` (1), as the shell's check does.

Ground: <https://gjs.guide/extensions/development/preferences.html>; <https://gjs.guide/extensions/review-guidelines/review-guidelines.html> for the import rule; `js/ui/extensionPrefsDialog.js` and `js/extensions/prefs.js` in the extensions app (tag 51.2); `org.gnome.Shell.Extensions.xml` for `ListExtensions`, and `js/ui/extensionSystem.js` (tag 51.2) for `getUuids`, `lookup` and `extension-state-changed`; the installed schema files of GNOME Shell, Mutter and settings-daemon 51 for the schema ids. For the portal set: `data/org.gnome.settings-daemon.global-shortcuts.gschema.xml.in` (gnome-settings-daemon tag 51.1, the same as the installed schema file); `cc_keyboard_manager_store_global_shortcuts`, `cc_keyboard_manager_get_global_shortcuts` and `append_sections_from_global_shortcuts_settings` in `panels/keyboard/cc-keyboard-manager.c` and `cc_keyboard_item_store_to_global_shortcuts_variant` in `panels/keyboard/cc-keyboard-item.c` (gnome-control-center tag 51.2.1); `gtk_accelerator_name_with_keycode` and `gtk_accelerator_name` in `gtk/gtkaccelgroup.c` (GTK tag 4.24.2); `shell_grab_accelerators_done` in `src/globalshortcuts.c` (xdg-desktop-portal-gnome tag 51.0), which answers success whatever ids the shell returns; `meta_display_grab_accelerator`, `reload_combos` and `index_binding` in `src/core/keybindings.c` (Mutter 51.2); `path_is_valid` in `gio/gsettings.c` (GLib tag 2.90.2). For the window: `ExtensionPrefsDialog` in `js/extensionPrefsDialog.js` and `OpenExtensionPrefs` in `js/extensionsService.js` of `org.gnome.Shell.Extensions.src.gresource` (tag 51.2); `serializeExtension` in `js/misc/extensionUtils.js` (tag 51.2) packs every number of `ListExtensions()` as `d`. For the capture: `on_key_pressed_cb`, `inhibit_system_shortcuts` and `uninhibit_system_shortcuts` in `panels/keyboard/cc-keyboard-shortcut-editor.c` and `normalize_keyval_and_mask`, `is_valid_binding` and `is_valid_accel` in `panels/keyboard/keyboard-shortcuts.c` (gnome-control-center tag 51.2.1); `gdk_toplevel_inhibit_system_shortcuts` (<https://docs.gtk.org/gdk4/method.Toplevel.inhibit_system_shortcuts.html>). No specification governs the conflict check or the normalisation, nor folding the portal shortcuts into it, nor the labels or the page layout: our own design.

## 10. Commands

Command modules arrive in v0.3.0. Each module is a source for the query engine and an action for the runner. The planned routes are:

| Command | Route |
| --- | --- |
| Caffeine | session inhibit |
| Dark or light style | the `color-scheme` key of `org.gnome.desktop.interface` |
| Clipboard | not yet chosen |
| Send to phone | GSConnect D-Bus |
| Terminal | ddterm D-Bus |
| Wi-Fi and Bluetooth | not yet chosen |

These routes are not yet checked against the services they call. #19 checks each route against its service and names the D-Bus interface or setting it uses, pinned to a release; GSConnect and ddterm are other extensions, so their interfaces are pinned at a release tag of each. Session inhibit and the routes not yet chosen are decided there.

Ground: No specification governs this: our own design.

## 11. Language mode

Language mode lets you type a sentence and have a local model pick one of Kompas's own commands. It runs against Ollama on localhost, is off by default and arrives after v0.3.0. It confirms before it acts. It chooses only from the command modules in section 10 and cannot run an arbitrary command or shell string. It sends nothing off the machine, consistent with the non-goals in section 1.3.

Ground: No specification governs this: our own design.

## 12. Build and toolchain

### 12.1 Language

Kompas is written in TypeScript only. GNOME Shell loads extensions as JavaScript (ES modules) in GJS, so the popup, the shortcut, the window list and paste back must be JavaScript or TypeScript. Rust was considered and declined: a Rust helper would be a second program to build, package and run beside the extension.

Ground: extensions are JavaScript modules, as described at <https://gjs.guide/extensions/overview/anatomy.html>. No specification governs the choice of TypeScript: our own design.

### 12.2 Compile and types

esbuild transpiles each TypeScript file to one JavaScript file with the same path under `dist/`: no bundling, no minification, no renaming. The zip keeps the source layout, and its code is readable and unminified: esbuild only removes the types and most comments. `gi://`, `resource://` and the GJS built-in modules stay as imports. `extension.js` and `prefs.js` are separate entry points, and a module that `prefs.js` imports never imports `St`, `Clutter`, `Meta` or `Shell`. `gnome-extensions pack` takes `extension.js`, `metadata.json`, `prefs.js`, the stylesheet and the schemas by default, so `make pack` passes every other top-level entry of `dist/` with `--extra-source`, read from `dist/` when the target runs.

Type definitions come from the `@girs` packages, starting with `@girs/gnome-shell`. TypeScript is pinned to the newest release that typescript-eslint supports.

Ground: the review guidelines (<https://gjs.guide/extensions/review-guidelines/review-guidelines.html>) ask for transpiled TypeScript that stays readable and unminified, and keep `Clutter`, `Meta`, `St` and `Shell` out of preferences; <https://gjs.guide/extensions/development/typescript.html>; the default file list in `subprojects/extensions-tool/src/command-pack.c` (tag 51.2). Kompas is not published on extensions.gnome.org (section 1.3), so these rules are its quality bar. No specification governs per-file output: our own design.

### 12.3 Quality tools

- **tsconfig:** `strict` plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noPropertyAccessFromIndexSignature`, `useUnknownInCatchVariables` and `verbatimModuleSyntax`.
- **ESLint (flat config):** typescript-eslint's type-aware `strictTypeChecked` and `stylisticTypeChecked` sets, with `no-explicit-any`, the `no-unsafe-*` rules, `no-floating-promises` and `switch-exhaustiveness-check` as errors. `@ts-ignore` and `@ts-nocheck` are refused, `@ts-expect-error` needs a description and an `eslint-disable` needs a reason.
- **Biome:** formats the code, and the check fails on an unformatted file.
- **knip:** reports unused files, exports and dependencies, and the check fails on any.
- **Vitest:** runs the unit tests of code with no GNOME imports.

Some `@girs` types are `any`, for example `Main.pushModal`, which the `no-unsafe-*` rules reject. `types/shell-types.d.ts` narrows each such gap to the type the shell source shows, with a `NOTE:` citing the source and a `TODO(#26)` for the upstream fix.

`make check` runs all of these and exits non-zero when one fails. Versions are pinned in `package.json` and `package-lock.json`, and Dependabot proposes updates.

Ground: No specification governs this: our own design.

### 12.4 Container

All Node tooling runs in a Podman container whose `Containerfile` pins the Node version. No Node or npm package is installed on the host. The `Makefile` targets are `image` and `deps` (the container and its packages), `build`, `check`, `format`, `pack` (the zip from an existing `dist/`), `zip` (build, then pack), `install`, `test` and `clean`. `make install` installs the zip with `gnome-extensions install --force`, which also compiles the schemas. The running shell keeps the old code, because it imports an extension module once per process: you see a change after you log out and back in, or in the headless harness (section 13.2). Any step that copies extension files by hand also runs `glib-compile-schemas --strict` on `schemas/`.

Ground: `subprojects/extensions-tool/src/command-install.c` and `js/ui/extensionSystem.js` (tag 51.2). No specification governs the container: our own design.

## 13. Testing

### 13.1 Unit tests

Vitest covers the code with no GNOME imports: app matching, ranking, history decay, query merging, the error containment of section 4.7 (section 3.3), the actions each result offers and the action list keys (section 7.1), the paste steps, the terminal rule and the paste fallbacks (section 7.2), and for the preferences window the capture rules, the clash labels, the reading of the `ListExtensions()` reply and a set that fails (section 9.2).

### 13.2 Headless shell harness

A test runs `gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800` under `dbus-run-session`, with its own `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME` and `XDG_RUNTIME_DIR`, so the developer's session is untouched. A small test extension drives Kompas and logs results. The script fails on a failed check, on a `Clutter:ERROR` abort and on any JavaScript error from Kompas.

The test extension covers:

- rapid open and close toggles;
- show and hide in one tick;
- close on focus loss;
- disable while open, which destroys the popup root, leaves no modal grab, returns `Main.actionMode` to `NORMAL` and removes the `kompas-toggle` binding;
- an app search, and an app found by a word that only its `GenericName` holds;
- launching an app from its result row, which closes the popup and runs the app's `Exec` line;
- a `NoDisplay=true` app staying out of the results;
- Down, Up and Escape from a virtual keyboard device moving the selection and closing the popup;
- Enter from a virtual keyboard device activating the selected result;
- the toggle shortcut, pressed on a virtual keyboard device, closing the open popup in `POPUP` mode and opening it again;
- the entry's icons (section 5.2): the find icon always and the clear icon only with text, both with an `icon-size` from Kompas's stylesheet, and a click on the clear icon from a virtual pointer emptying the entry with the popup still open and the focus in the entry;
- the entry's menu inside the grab (section 5.5): a secondary click from a virtual pointer opens it with one more modal grab and the focus in the menu, and Escape closes it with the popup still open, the grab count and `Main.actionMode` as before and the focus back in the entry; the toggle shortcut pressed while the menu is open closes the menu and the popup and leaves no grab; and disabling Kompas with the menu open leaves no grab, `Main.actionMode` at `NORMAL` and no `kompas-*` actor;
- a press from a virtual pointer device inside the box keeping the popup open, and one outside it closing the popup (with `empty-state` set to `nothing`, so no row lies under the press);
- `monitors-changed` while the popup is open placing it on the primary monitor again, and the closed popup ignoring it;
- a `kompas-toggle` binding that another owner already registered: Kompas logs a warning, runs without a shortcut and leaves that binding in place on `disable()`;
- an `enable()` that throws, which leaves no popup and no actor behind;
- a pick raising a result on the next search for the same query, and the history file holding that pick with only the four fields of section 8.2;
- the empty state (section 5.7): `empty-state` defaults to `recent`; with `recent`, the result picked last shows first, at most 5 rows show, none twice, with no provider result and no closed window although the check picked one of each first, and a pick from the empty state is stored under the empty prefix and shows first next time; `nothing` shows no rows; `favourites` shows the apps of `org.gnome.shell favorite-apps` in order, which the check sets to the test apps with an unknown id, a `NoDisplay=true` app and a repeated id, and restores afterwards; and an empty state that throws logs `empty state failed` without the error message, lists nothing and leaves typing working;
- high contrast (section 5.2): turning `org.gnome.desktop.a11y.interface high-contrast` on in the throwaway settings while the popup is open gives line 2 full opacity and a bold name, the next open keeps both, and turning it off dims line 2 again; the check restores the key's old value;
- right to left (section 5.2): with the text direction set to right to left on Kompas's own popup root, the action rows' wide padding moves from the left to the right. `clutter_actor_set_text_direction` passes the direction to every child and a new child takes its parent's (`clutter/clutter/clutter-actor.c`, Mutter 51.2), so the check changes nothing outside Kompas and sets the old direction back afterwards. The shell reads its default direction once at startup, from `CLUTTER_TEXT_DIRECTION` or the locale (`clutter_get_text_direction` in `clutter/clutter/clutter-context.c`), so a whole right-to-left shell would need a run of its own;
- result actions (section 7.1): Tab shows the selected result as the header with Open and New Window for the stopped test app, the default selected, and Escape or Tab returns to the results with the same row selected; Shift+F10 and the Menu key open the list and close it again (action-list-menu-keys); a letter typed in the action list searches again; a secondary click from a virtual pointer opens the list for that row; New Window opens another window of the running window app, whose list holds Open, New Window and Quit, Quit closes all its windows, and Close on a window row closes that window;
- Copy on an invented provider result with `clipboardText` calls `ActivateResult` and puts the text on the clipboard; the test extension serves an invented Files provider, whose desktop id is `org.gnome.Nautilus.desktop`, and a fake `org.freedesktop.FileManager1` on the throwaway session bus: Show in Files calls `ShowItems` with the result's URI and an empty startup id, a refused `ShowItems` logs the D-Bus error name without the path and calls `ActivateResult`, Copy Path puts the file's path on the clipboard, and a `trash:///` result offers no Copy Path. The harness writes an invented `org.gnome.Nautilus.desktop` into the throwaway data folder and gives the Files provider the object path of the host's Nautilus provider, so it shadows that one (section 6.3) and the host's Nautilus never starts;
- paste back through Kompas's own code (section 7.2): Enter on a stand-in keyboard pastes the invented `clipboardText` into a Gtk 4 text field (`tests/shell/kompas-paste-entry.js`, an invented client that writes its text to a file) with Ctrl+V and without an `ActivateResult` call (`paste-gtk-entry`), and into Ptyxis running `cat` under `stty raw` with Ctrl+Shift+V, chosen because the window's app lists `TerminalEmulator` (`paste-terminal`); `paste-no-seat-keyboard` activates the result with no other keyboard on the seat and finds no keys in the window, the text on the clipboard, the reason in the log without the text, and Kompas's device gone; `paste-fallback` kills the window while the popup is open and finds the text on the clipboard and the reason in the log without the text. Each stand-in settles only after Kompas disposed its device. The prototype check `paste-terminal-ctrl-v` stays: it sends Ctrl+V into Ptyxis from a new device, while a second virtual keyboard stands in for the desktop's, and Ptyxis delivers the control character 0x16 instead of the text. Mutter gives the seat a keyboard only while a keyboard device exists (`lookup_device_capabilities` in `src/wayland/meta-wayland-seat.c`, Mutter 51.2), and the headless shell has none. The harness puts a failing `systemd-run` stub first in Ptyxis's `PATH`, because `ptyxis-agent` wraps each command in `systemd-run --user --scope` when that runs (`has_systemd` in `agent/ptyxis-run-context.c`, Ptyxis tag 50.1) and the throwaway session has no systemd user manager;
- a virtual keyboard is disposed only after the seat state shows that its last key cleared (section 7.2); the settle step uses a modifier the device never sent, and `settle-needs-free-modifier` checks that a device which sent both Shift and Alt is refused instead of disposed early;
- an apps search that throws, which logs `apps search failed` without the typed text or the error message while the provider results still show, and Enter on a result whose `activate()` throws, which closes the popup and logs the result id the same way (section 4.7); the check patches the prototype of Kompas's own `AppSource`, which it imports by the file URI the extension system loaded, and restores it afterwards;
- shortcut clashes (section 5.4), each logged once and never naming Kompas's own setting:
  - a custom shortcut on Kompas's keystroke is logged without its name;
  - an invented extension (`kompas-clash@local`) whose `as` and `s` keys hold Kompas's keystroke is logged by its uuid, also after it is disabled and enabled again;
  - an invented extension with an uncompiled schema (`kompas-unreadable@local`) is logged as unreadable;
  - a portal shortcut of an invented app (`local.kompas.PortalApp`) on Kompas's keystroke is logged as `app <app id> shortcut <shortcut id>`, also after the app's shortcuts change, and its description is not logged;
- search providers (section 6.3), served by the test extension as two invented providers, one that answers at once and one that answers only when a check releases it:
  - their results show without a kind icon, keep the empty kind column and show line 2;
  - a slow provider adds its group later without moving the selection;
  - a late group keeps the app row's actor in place (`late-results-keep-rows`);
  - an invented provider result named with `<` and `&` shows its name as written, with the query in bold (`provider-name-escaped`), and the test app's row bolds the word its query matched (`app-name-bold`);
  - a refined query calls `GetSubsearchResultSet`, and Enter calls `ActivateResult` with the terms;
  - a provider in `disabled` is not called;
  - a provider that fails logs its D-Bus error name without the message;
  - an `AutoStart=false` provider whose bus name has no owner is not logged;
- window results (sections 6.2 and 7.1):
  - part of a window title shows the window, and so does the name of the window's app when no title contains it;
  - only a window row carries a kind icon, an app row's icon and text start at the same x as a window row's, the rows show the app name and the app's comment on line 2, and the list's `max-height` fits 8 rows;
  - a window row and an app row are labelled by line 1 and described by line 2, and a one-line row has no description (`row-accessible-names`); the action header is labelled and described like its result row, and each action row is labelled by its action (`action-list-accessible-names`);
  - a window row sits right above its app's row when both match;
  - Enter, a click and Ctrl+Enter on a window row give that window the focus, and Ctrl+Enter on the running window app opens another window of it;
  - a window on another workspace makes that workspace active, and a result whose window closed after the search activates nothing;
  - a window activated from the popup over the overview hides the overview, and the test windows close at the end;
- the text size of section 5.2: with the popup open, `text-scaling-factor` at 1.5 makes the box's 40em width 1.5 times as wide, and the width returns after a reset;
- the settings of section 9: `max-results` at 2 cuts the apps and windows for a query that lists more than 2; the preferences window's conflict check, imported from the installed Kompas into the shell process, names a GNOME key by its summary, an invented custom shortcut by its name, the fixture extension by its name and an invented app by its id, and names nothing for a free keystroke; and `OpenExtensionPrefs` on `org.gnome.Shell.Extensions` maps a window titled `Kompas`, which a failure in `prefs.js` would retitle `Extension Error`. The harness has no session manager to pass the compositor's display to D-Bus activation, so that check passes `WAYLAND_DISPLAY` with `UpdateActivationEnvironment` before the call.

A check that clicks a row with the virtual pointer waits until the stage picks that row at the pointer's position. A pick skips an actor, and every actor inside it, when the point lies outside the paint volume that `clutter_actor_finish_layout` stored for it. That happens only in the frame update, while `get_transformed_extents` lays out a new row at once (`clutter_actor_pick` and `clutter_actor_get_transformed_extents` in `clutter/clutter/clutter-actor.c`, `handle_frame_clock_frame` in `clutter/clutter/clutter-stage-view.c`, Mutter 51.2). So a press sent after a search grew the list but before the next frame lands on the popup root (#124). A person clicks only a row that was drawn, so Kompas needs no change for this. No specification governs the wait: our own design.

`shortcut-toggles` waits until Mutter resolves Super and the slash key to a binding before it presses them. `meta_display_add_keybinding` registers a name at once, but `meta_prefs_add_keybinding` only queues a keybindings change, and Mutter rebuilds its binding table in an idle callback at `META_PRIORITY_PREFS_NOTIFY`, which is `G_PRIORITY_DEFAULT_IDLE + 10` (`src/core/keybindings.c`, `src/core/prefs.c` and `src/meta/common.h`, Mutter 51.2). Until that callback runs, the table still holds the binding from before `disable()`, whose handler is marked removed, so a key press finds no handler. `disable-while-open` re-enables Kompas right before `shortcut-toggles`, and on a slow runner with software rendering the check pressed the keys before the rebuild (#126). `meta_display_get_keybinding_action` looks a key up in the same table a press uses, so the check polls it for the slash key's keycode with the Super modifier until it returns an action other than `NONE`. The binding goes live once the main loop has no busier source ready, which in a container held to 2 CPUs took at most 161 ms after the check started. A person does not press the shortcut that soon after enabling Kompas, so Kompas needs no change for this. No specification governs the wait: our own design.

New Window and Ctrl+Enter on the running window app start a second copy of the window client, because `shell_app_open_new_window` (`src/shell-app.c`, GNOME Shell 51.2) launches an app again when it has neither a `new-window` desktop action nor an `app.new-window` action, and the client is `NON_UNIQUE`. That copy maps its Alpha and Beta windows one at a time, and on a loaded CI runner the second can map after the first has been seen. So the cleanup after such a check waits, with a time limit, until each extra copy has mapped both windows, and only then closes them (#135). Closing only the windows seen at one moment left a late window open, and every later window check then found two Beta windows. Each window check also starts from one Alpha and one Beta of one copy: any other set of test windows closes before the client launches again. No specification governs these waits: our own design.

The test extension keeps the helpers its checks share in `tests/shell/kompas-test@local/helpers.js` and the invented providers and file manager in `fake-providers.js`. Each topic has a file of its own (`lifecycle-checks.js`, `input-checks.js`, `entry-checks.js`, `window-checks.js`, `provider-checks.js`, `history-checks.js`, `settings-checks.js`, `style-checks.js`, `action-checks.js`, `paste-checks.js` and `screenshot-checks.js`) that exports its checks as `[name, function]` pairs, and `extension.js` runs them in that order. Each check sets up the state it needs, so none depends on a check that ran before it. The function of each check opens with a comment that cites its section of this document, and `scripts/checks/shell-checks.fish` fails when two checks share a name or a check lacks that comment. No specification governs this layout: our own design.

After a run, the script stops every process whose environment carries the tree's `XDG_RUNTIME_DIR`, lazily unmounts what is mounted under the tree (gvfs and the document portal use FUSE), and then removes the tree. A crashed shell leaves these behind: the services it activated outlive `dbus-run-session`, and one of them recreates `runtime/dconf/user` after a plain `rm`. `--self-test-cleanup` checks this: after the first passing check it starts a detached process of the session, ends the shell with SIGKILL, runs the cleanup and fails if a process, a mount or the tree is left. No specification governs this: our own design.

`make test` runs `scripts/test-shell.fish`. The script builds the zip, creates a `mktemp -d` tree and starts the shell under `dbus-run-session` in a clean `env -i` environment. Inside that session it installs Kompas from the zip with `gnome-extensions install --force`, copies the test extension (`tests/shell/kompas-test@local`, plain JavaScript, never shipped) and the two fixture extensions `kompas-clash@local` (its schema compiled with `glib-compile-schemas`) and `kompas-unreadable@local` (left uncompiled), which stay disabled until their check enables them, and the invented `tests/shell/kompas-test-app.desktop` and `kompas-hidden-app.desktop` into the throwaway `XDG_DATA_HOME`, writes a launch app whose `Exec` creates a marker file in the throwaway home, copies `tests/shell/kompas-test-window.js` (a Gtk 4 client in GJS that opens two windows with invented titles) and writes a window app that runs it, with `SingleMainWindow=false` so the shell can open another window of it, writes the paste entry app and the paste terminal app (the latter with `Categories=System;TerminalEmulator;`), writes the five providers' `.ini` files (the two above, one that fails, one whose bus name nothing owns, and the Files provider) into a throwaway system data folder that comes first in `XDG_DATA_DIRS`, sets `org.gnome.shell enabled-extensions` in the throwaway settings, Kompas first, and lists the host's providers in `org.gnome.desktop.search-providers disabled` there, except Nautilus, which the Files provider shadows, so the throwaway session never starts a host app. It passes the log's path to the shell in `KOMPAS_TEST_LOG`, so the test extension can find a warning Kompas logged. The test extension waits for the shell's `startup-complete` signal, hides the overview, runs the checks and logs one `KOMPAS-TEST PASS <name>` or `KOMPAS-TEST FAIL <name>: <reason>` line per check, then `KOMPAS-TEST DONE`. Each check waits on a condition with a time limit. The script stops the shell it started when `DONE` appears or after 120 seconds (`KOMPAS_TEST_TIMEOUT` sets another limit in seconds), removes the tree (`--keep` keeps it) and exits non-zero on a failed check, a missing `DONE`, a `Clutter:ERROR`, `Bail out`, or a JavaScript error from an extension named `kompas*`. With `KOMPAS_TEST_ONLY=<name>` the test extension runs only the check of that name, and a name that no check has logs `KOMPAS-TEST FAIL harness`, which fails the run. The same holds for a `Gjs-CRITICAL` whose stack names a `kompas*` file. GJS writes the message on the `JS ERROR` or `Gjs-CRITICAL` line and the stack on the lines after it, so the script looks for the extension's path in both. A critical whose stack names only shell files does not fail the run: after a check that used a virtual device, the shell's `KeyboardManager` (`js/ui/keyboard.js`, tag 51.2) reads `device_type` from a `last-device-changed` device that Mutter has already disposed (`scripts/lib/shell-log.fish`, checked by `scripts/checks/shell-log.fish`). With `--screenshots <dir>` the script passes the folder in `KOMPAS_TEST_SCREENSHOTS`, and after the checks the test extension opens the popup on results of both kinds and saves `popup-dark.png` and `popup-light.png`, cropped to the popup with a 24 px margin. `Shell.Screenshot.screenshot_area` paints the stage to a buffer on demand (`src/shell-screenshot.c`, tag 51.2), so it works on the virtual monitor. The user session mode prefers dark, so the extension sets `org.gnome.desktop.interface color-scheme` to `prefer-light` for the light style (`getStyleVariant` in `js/ui/main.js`, tag 51.2) and waits for the theme context's `changed` signal. It turns `enable-animations` off for the step, because St animates a style change such as the selected row's background only while animations are on (`st_widget_recompute_style` in `src/st/st-widget.c`, tag 51.2), and a shot taken during that animation misses the highlight. A failed screenshot logs `KOMPAS-TEST FAIL screenshots`. CI does not pass the option. GNOME Shell loads an extension only when it is in that list and under `gnome-shell/extensions/<uuid>/` in the user data directory or a system data directory.

Ground: `--headless` selects Mutter's headless native backend (`src/core/meta-context-main.c`, Mutter 51.2), and `gnome-shell --help` on 51.2 lists every flag used; extension loading is in `js/ui/extensionSystem.js` and `collectFromDatadirs` in `js/misc/fileUtils.js` (tag 51.2); the test extension creates its virtual keyboard and pointer with `Clutter.Seat.create_virtual_device`, as the on-screen keyboard in `js/ui/keyboard.js` (tag 51.2) does. No specification governs the harness layout: our own design.

### 13.3 Continuous integration

GitHub Actions runs the fish guards of `scripts/checks/` on the runner (job `guards`), except `pot.fish`, which needs gettext 0.24 or later and runs in job `shell`'s Fedora container before the shell test (section 5.8) and `make check` in the build container (job `check`). Job `shell` builds `dist/` in the same container, then runs `scripts/test-shell.fish --no-build` and `scripts/test-shell.fish --no-build --self-test-cleanup` in a `fedora:45` container, which packs the zip with `make pack`. The container installs the `gnome-shell` package Fedora 45 ships on the day of the run, which can move past 51.2 with a point release. The window client of section 13.2 needs no package of its own, because the `gnome-shell` package requires `gjs` and `gtk4`; the same holds for the paste entry client. The paste terminal checks need `ptyxis`, which the container installs. Mutter renders in software there, with no GPU. The container gets two things a desktop has: `/run/systemd/seats` is removed, because the image has that folder without a running systemd and `js/misc/loginManager.js` (tag 51.2) would then pick logind; and a system D-Bus is started for the shell's system-bus clients. Both steps live in the workflow, never in the harness, which must not start a system bus on a developer's machine. One required job named `conclusion` depends on all other jobs and fails unless each of them succeeded, so a failed, cancelled or skipped job fails the required check.

Ground: the `needs` context and its `result` values in <https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#needs-context>. No specification governs the job layout: our own design.

## 14. Releases

| Release | Results and features |
| --- | --- |
| v0.1.0 | Apps |
| v0.2.0 | Open windows, search providers, actions (section 7), pick history ranking (section 8), configurable empty state, preferences window |
| v0.3.0 | No new features: build limits on complexity and the refactors that keep the code within them |
| v0.4.0 | Commands (section 10) |

Language mode (section 11) follows v0.4.0 and has no release number yet.

Ground: No specification governs this: our own design.
