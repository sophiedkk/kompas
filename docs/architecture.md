# Kompas architecture

Kompas is a keyboard launcher for GNOME Shell 51. You press a shortcut, type, and pick an app, an open window, a search provider result or a command. This document is the design record. It describes the design as it stands, and code and issues cite its section numbers. A decision names the source that governs it. A decision without a cited source is Kompas's own design: no specification governs it.

## 1. Purpose and scope

### 1.1 Purpose

Kompas gives GNOME Shell one popup for launching apps, switching windows, using the search providers you already have, and running commands. It has these fixed identifiers:

- **UUID:** `kompas@sophiedkk.github.io`
- **GSettings schema:** `org.gnome.shell.extensions.kompas`
- **License:** GPL-3.0-or-later
- **Target:** GNOME Shell 51 only (`"shell-version": ["51"]` in `metadata.json`)
- **Session mode:** the user session only. Kompas is disabled while the screen is locked.

`metadata.json` has no `version` key, which extensions.gnome.org sets. It has no `session-modes` key, which the review guidelines say to drop for a user-only extension.

Ground: `uuid`, `shell-version`, `session-modes` and the default mode `user` are in <https://gjs.guide/extensions/overview/anatomy.html>. The other keys are in <https://gjs.guide/extensions/review-guidelines/review-guidelines.html>. GNOME Shell matches each `shell-version` entry as a prefix, so `"51"` covers every 51.x release (`js/ui/extensionSystem.js`, tag 51.2).

### 1.2 Why Kompas exists

Kompas replaces a fork of Search Light, which borrows the overview's search entry and result list. It reparents `Main.overview.searchEntry` and `Main.overview.searchController`. It overrides `Main.overview.toggle`, `Main.overview.hide` and `SearchResult.prototype.activate`. That borrowing caused three failures:

- a shell abort when the popup closed, because a focus handler re-entered `hide()` while Clutter unrealized a still-mapped actor;
- a paste bug, because the override of `activate` kept the popup open after a result ran;
- broken overview search after the extension was disabled.

Kompas never touches overview actors and draws its own popup (section 5). The overview exposes those actors as the getters `searchController` and `searchEntry`, and `SearchResult.activate()` calls `Main.overview.toggle()` (`js/ui/overview.js` and `js/ui/search.js`, GNOME Shell 51.2). Kompas depends on neither.

### 1.3 Non-goals

- **Publishing on extensions.gnome.org.** Its review guidelines say "Extensions must not be AI-generated" (<https://gjs.guide/extensions/review-guidelines/review-guidelines.html>). They allow AI as a learning aid or a development tool, and most of Kompas is written with an AI assistant, as the README says. Kompas is installed from a zip.
- **Sending data off the machine.** The web search row (section 10.3) and a quick link (section 10.7) hand an address to your browser when you pick it. Kompas itself connects to nothing. A script of yours (section 10.13) is your own program and can do what you can. The optional language mode (section 11) talks to localhost only.
- **GNOME Shell versions before 51.**

## 2. Sources

Decisions cite these grounds.

- **Source:** GNOME Shell and Mutter at tag 51.2, cited by path, for example `js/ui/overview.js`, and GLib at tag 2.90.2, the version GNOME 51 ships (<https://gitlab.gnome.org/GNOME>). It includes the D-Bus interface XML under `data/dbus-interfaces/` and the extensions tool under `subprojects/extensions-tool/`.
- **Guides:** the GJS guide for extensions (<https://gjs.guide/extensions/>) and the GLib, GIO, GTK and Mutter API documentation (<https://docs.gtk.org/>, <https://mutter.gnome.org/>). API pages can be past 51, so a claim from them is also checked against the installed typelib.
- **Specifications:** the Desktop Entry Specification 1.5 (<https://specifications.freedesktop.org/desktop-entry/1.5/>) and the XDG Base Directory Specification 0.8 (<https://specifications.freedesktop.org/basedir/0.8/>).
- **GSettings schemas** that GNOME Shell, Mutter and gnome-settings-daemon 51 install.

The record cites no internal document or other extension as an authority.

## 3. Overview

### 3.1 Components

```mermaid
flowchart TD
    Shortcut["Shortcut (GSettings, IGNORE_AUTOREPEAT)"] --> Popup
    Popup["Popup UI (St widgets, keyboard, preview pane)"] -->|typed text| Engine
    Engine["Query engine (ask, merge, rank)"] --> Popup
    Engine --> Apps["Apps (Shell.AppSystem)"]
    Engine --> Windows["Windows (Meta.Display)"]
    Engine --> Providers["Search provider client (D-Bus)"]
    Engine --> Commands["Command modules"]
    Engine --> Web["Web search (default browser)"]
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

- **Popup UI:** Kompas's own `St` widgets and the keyboard handling (section 5).
- **Query engine:** `CombinedSource`, which asks a list of sources that share one interface (section 6.4) and names none of them.
- **Pick history:** one JSON file that records what you picked for which prefix (section 8).
- **Action runner:** a role, not a module. The popup closes and calls the result's own `activate` with the chosen action (section 7).
- **Command modules:** `CommandSource` lists them. Each result acts on the session or opens a window (section 10).
- **Language mode:** a local model that maps a sentence to one of Kompas's own commands (section 11). It is off by default.
- **Preferences window:** a libadwaita window that edits the settings (section 9).

Ground: the file layout (`extension.js`, `prefs.js`, `metadata.json`, `schemas/`) comes from <https://gjs.guide/extensions/overview/anatomy.html>.

### 3.3 Source layout

Code that needs no GNOME import (matching, ranking, history arithmetic, query merging) lives in modules that Vitest can load. Code that imports `gi://` or `resource:///` modules stays in thin adapter modules that call the plain code. This split lets unit tests cover the logic without a shell (section 13). Declaration files live in `types/`, outside `src/`, so the per-file transpile (section 12.2) does not turn them into empty modules.

## 4. Extension lifecycle

### 4.1 Enable and disable

`enable()` creates every object, connects every signal and adds every main loop source. `disable()` undoes all of `enable()`: after it returns, nothing of Kompas runs. Module scope and the `Extension` constructor create no GObject (no `Gio.Settings`, no `St` widget) and connect no signal. Static data and built-in types such as `Map` are allowed, and anything they hold is cleared in `disable()`.

There are two exceptions. The clipboard history survives a screen lock (section 10.11). A script that shows no output runs on in a service of its own (section 10.15).

When a step of `enable()` throws, `enable()` undoes the steps that ran and rethrows. The shell catches the error, logs it and sets the extension's state to ERROR without calling `disable()`. Partial work would otherwise stay connected.

Ground: the review guidelines (<https://gjs.guide/extensions/review-guidelines/review-guidelines.html>) require that an extension creates nothing before `enable()`. `disable()` destroys every object, disconnects every signal and removes every main loop source. `_callExtensionEnable` in `js/ui/extensionSystem.js` (tag 51.2) shows the error path.

### 4.2 Resources that `disable()` releases

- Signals (section 4.3), actors, main loop sources and bus name watches, the waits of a command's OSD (section 10.1) among them.
- The shortcut and hotkey slots, with `Main.wm.removeKeybinding` (sections 5.4 and 10.10).
- The caffeine inhibitor (section 10.5) and the clipboard watcher (section 10.11).
- The services whose output Kompas waits for, their notification source and the reads of scripts (section 10.15).
- The first run's notification and its pending decision (section 4.8).
- The popup's modal grab, and the popup, removed from the chrome before it is destroyed (section 5.5).
- Every `Gio.Cancellable`. Those of provider calls, index queries and the preview pane's reads (sections 6.3, 6.5 and 5.13) are also cancelled on close.
- Every virtual input device (section 7.2).
- Every `Gio.Settings`, disposed with `releaseSettings` (`src/release-settings.ts`), Kompas's own last.

A `Gio.Settings` object that the garbage collector frees can freeze the process for good (issue #333). The collector holds the lock of the GJS toggle queue and waits for the lock of the settings backend. The dconf thread holds that lock while it reports a change, and waits for the first. `run_dispose()` takes the object off the backend's list outside the collector. So Kompas disposes each one it creates as soon as it is done with it, also those of a single read (sections 6.5 and 9.2) and the preferences window's.

`enable()` registers an undo for each resource as it creates it, in an `UndoList` (`src/lib/undo.ts`). `disable()` runs the list newest first. An undo that throws is logged without user data and does not stop the rest. The same list releases the partial work when `enable()` throws (section 4.1).

The order matters in three places. The shortcut goes first, so it cannot open a popup that is being destroyed. The popup goes before the paste-back module, because closing the popup ends its paste session (section 7.2). The history closes after everything that can record a pick (section 8.2).

Ground: `g_settings_backend_watch_weak_notify` and `g_settings_backend_dispatch_signal` in `gio/gsettingsbackend.c` (GLib 2.90.2). `update_heap_wrapper_weak_pointers` and `wrapped_gobj_toggle_notify` in `gi/object.cpp` (GJS 1.90.0). `addKeybinding` and `removeKeybinding` in `js/ui/windowManager.js` (tag 51.2). `removeKeybinding` calls `allowKeybinding(name, Shell.ActionMode.NONE)` when the display removes the binding, so Kompas does not call `allowKeybinding` itself.

### 4.3 Signal trackers

Each owner keeps a tracker per lifetime, so ending a lifetime disconnects only its own signals:

- The extension tracks the settings it watches while it is enabled.
- The popup keeps one tracker for its own lifetime and one for the signals that live only while it is open. Closing the popup disconnects only the second.
- The shortcut and app modules keep their own.
- A paste back keeps one per wait (section 7.2), because that wait runs after the popup has closed.

A tracker is a `SignalTracker` (`src/signal-tracker.ts`). The shell's `disconnectObject` works per emitter, and no call disconnects every emitter at once. So `SignalTracker` keeps the set of emitters it connected, and `disconnectAll()` disconnects each one. A single shared tracker disconnected the extension's long-lived signals on every close in the Search Light fork.

Kompas uses `connectObject` because the shell installs it on `GObject.Object.prototype` for all code in the shell process (`js/ui/environment.js`). The shell's `EventEmitter` class (`js/misc/signals.js`), the class of `Main.extensionManager`, has it too. `TransientSignalHolder` is a class that only the internal module `js/misc/signalTracker.js` exports, so Kompas does not import it.

`prefs.js` runs in the separate preferences process (section 9.2), where `connectObject` does not exist. There it connects with plain `connect()` on widgets and settings that the window owns. On the window's `close-request` it disconnects its handlers on the settings object, removes its bindings with `Gio.Settings.unbind()` and cancels a `ListExtensions()` call that may still run. The widgets' own handlers end with the widgets.

### 4.4 Re-entrant handlers and state

- A handler for input or key focus changes no actors when the change can re-enter the same handler. It marks the state first, disconnects the handler, and then changes the actors. Or it defers the change to an idle callback.
- `open()` and `close()` are safe in any order, including both in the same tick.
- `close()` sets the `closing` state before it changes any actor, so a second call returns at once.

The popup's state (`closed`, `open`, `closing`) is a UI state, not a lifecycle guard, which the gjs.guide best practices advise against. `Popup#destroyed` is the one exception: at shell exit `uiGroup` destroys the popup (section 5.1), and `disable()` can call `destroy()` again.

Ground: <https://gjs.guide/extensions/review-guidelines/best-practices.html> for lifecycle flags. The popup state comes from the shell abort in section 1.2.

### 4.5 Timers

A timer callback that throws is logged and dropped. It never stops the timer or leaves a source behind.

### 4.6 Signal names and logging

- Check every GNOME Shell signal name in the source before you connect to it. A wrong name fails without an error. The `Overview` class emits `showing`, `shown`, `hiding` and `hidden` (`js/ui/overview.js`, tag 51.2), not `overview-showing` or `overview-hidden`.
- Logs carry result ids and counts. They never carry typed text or clipboard contents.

### 4.7 Errors from sources and actions

The popup searches on every keystroke and activates a result inside its key and button handlers. An exception there would reach the shell's event handling.

`CombinedSource` runs every call to a source (`open`, `search`, `answer`, `resolve` and `close`) through `contained` in `src/lib/contain.ts`. A call that throws is logged as `<source name> <call> failed` and adds no results. The other sources still open, answer and close. `Popup` closes before it activates a result (section 5.5). An `activate()` that throws is logged as `activating <result id> failed`, so the popup stays closed.

A log line names the error and its top stack frame by file name. It leaves out the error message, because a message can carry typed text (section 4.6). A provider chooses its own result ids, and an id can hold the search terms. So a provider result is logged as `provider:<desktop id>` only (`GetInitialResultSet` in `data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml`, tag 51.2). Provider calls log the D-Bus error name, never its message (section 6.3).

**A shell that changed.** A static import of a name or library that is gone stops the whole extension from loading. So `showScreenshotUI`, `formatTimeSpan`, `NotificationPolicy`, GnomeDesktop, libsoup and Tsparql are looked up where one feature uses them, and only that feature is lost. ESLint refuses the static imports, and the check `shell-api` names each undocumented part of the shell that is gone. On closing, each step runs even when another throws, so the popup's layer over the screen always goes. Mutter ends the grabs of a hidden actor (`clutter/clutter/clutter-actor.c`, Mutter 51.2), so you get your keys back even when `popModal` fails. An opening that throws closes the popup.

### 4.8 The first run

Nothing on the screen tells you how to open Kompas, so the first time it runs it says so once, in a notification (issue #312). The title is "Kompas Is Ready". The text depends on the shortcut:

| Shortcut | Text |
| --- | --- |
| Works | "Press Super+K to open it" |
| Another shortcut has the same keys (section 5.4) | "Another shortcut also uses Super+K. Choose a different one in the settings" |
| None set, or Mutter refused it | "Choose a shortcut in the settings to open it" |

Kompas builds the shortcut's name from the accelerator text: the names of the modifiers, then the character the key gives, or the key's own name when it gives none.

The button Settings opens the preferences, and a click on the notification opens the popup, both after the calendar and overview close. It has normal urgency, so Do Not Disturb keeps it in the list without a banner.

Kompas decides once the read of the pick history ends (section 8.2), because that read tells whether there was a file. It sets the key `welcome-shown` (section 9.1) before it shows the notification, so it never shows twice. Someone who updates has no such key yet. Kompas counts somebody as returning when the history file exists or any key of its schema has a value of its own.

Earlier releases opened with Super+/. The default is now a letter, because `/` needs Shift on layouts such as the German one. A new default also reaches everyone who never chose a shortcut. So a returning user without a shortcut of their own gets the same notification with the title "Kompas Has a New Shortcut" (issue #334). One who chose a shortcut gets none.

`disable()` destroys the notification's source, and with it the notification. The headless harness (section 13.2) sets the key before it starts the shell.

Ground: `js/ui/messageTray.js` and `js/ui/notificationDaemon.js` (tag 51.2); `gio/gsettings.c` (GLib 2.90.2). No default in the schema files of GNOME Shell and Mutter 51.2, gnome-settings-daemon 51.1 and gsettings-desktop-schemas 51.0 uses Super+K.

### 4.9 What Kompas protects

**What it protects.**

- Kompas runs a command or a script, opens a result and pastes only after you press Enter, click or press a hotkey. Typing only searches. That can start a search provider's service, as in the overview, and looks up a path that you type, which can mount a network folder (section 10.16). With the preview open, selecting a file reads it, and can make a thumbnail and store it in the shared cache (section 5.13).
- A script runs only while its bytes are the ones you approved, from a private copy of them (sections 10.14 and 10.15).
- Kompas writes no typed or copied text, script name or script output to the log. The pick history keeps on disk what you typed to pick a result (section 8.2).
- The clipboard history is off by default. It stays in memory, except an item that you save as a snippet.
- A script runs in a service of its own with a task limit, so one that runs wild harms itself before your session. One that shows output also has a time limit and an output limit.

**Whom it trusts:** the system, programs that already run as you, installed apps and their search providers (which get what you search for, as in the overview), and you when you approve a script.

**What it does not protect against.**

- A program that runs as you, or that may write to your home folder or your settings. It can change an approval or Kompas itself.
- What an approved script does, with the programs it calls and the files it reads. The approval shows you the text, and not how the program that runs it reads that text.
- Other users of the computer, who can read a script's text while it runs, because it is a process argument (section 10.15).
- The app that opens an address or a file.
- Invisible characters in text that you paste with Kompas.
- A password in the clipboard history, when the app you copied it from does not mark it as secret.
- Snippets, which are plain text in your settings.
- Text that you paste with Kompas: it stays on the clipboard.
- Somebody at your unlocked computer.

**At the lock screen.** GNOME turns Kompas off while the screen is locked, so no hotkey of Kompas works there. The clipboard history stays in memory (section 10.11). A script whose output Kompas waits for is stopped, and any other script goes on.

Ground: `metadata.json` names no session mode, so the extension system disables Kompas in `unlock-dialog` (`js/ui/extensionSystem.js`, tag 51.2).

## 5. Popup and keyboard

### 5.1 Own widgets, no overview actors

The popup is a tree of Kompas's own `St` widgets. Kompas adds it once with `Main.layoutManager.addTopChrome(actor)` when it builds the popup, hidden. It removes it with `Main.layoutManager.removeChrome(actor)` right before it destroys it on disable. Opening raises the popup to the top of `uiGroup`, because chrome added after Kompas started sits above it, and shows it. Closing hides it. A hidden actor is never picked, so the closed popup takes no input.

The popup stays on the stage while it is closed, because the shell does not disable extensions when it exits. A popup off the stage is held only by JavaScript, so GJS's final sweep destroys it. The `destroy` handler that `ShellEntry.addContextMenu` connects on the entry then runs during the sweep, which GJS blocks with a critical (issue #142, owner decision 2026-12-20). On the stage, the popup goes when the layout manager destroys `uiGroup`. Kompas destroys it from `uiGroup`'s `destroy` signal, which runs before Clutter destroys the children. The entry menu's `BoxPointer` sits in `uiGroup` too, and the entry's `destroy` handler needs it.

Kompas never reparents `Main.overview.searchEntry` or the search controller. It never overrides a `Main.overview` method or `SearchResult.prototype` (section 1.2).

Ground: `js/ui/layout.js`, `js/ui/shellEntry.js`, `js/ui/extensionSystem.js` and `js/ui/main.js` (tag 51.2); `clutter/clutter/clutter-actor.c` (Mutter 51.2).

### 5.2 Look

The popup follows the shell theme, without blur.

Apps and commands are tiles in the row of icons (section 5.12). Any other result is a row of one line: its own icon, its name and its description. The description is dimmed and has the size of the name (section 5.10). It is the owning app's name for a window, the desktop file's `Comment` for an app (`get_description()`, GLib 2.90.2), and what Enter does for a command (section 10.1). A tile does not show it. The dimming is the label's opacity, because St's CSS has no opacity property (`src/st/st-theme-node.c`). The list scrolls when it is taller than `list-rows` units (section 9.1). The scroll bar sits beside the rows, because an overlaid bar, as in the overview, would cover the selected row.

**Card headings.** A card's heading (section 5.10) is an icon and a bold label. A provider's shows the app's icon and name, as in the overview (`ProviderInfo`, `js/ui/search.js`). Its role is `Atk.Role.HEADING` (section 5.15 names it). The card's rows get no relation to it, because ATK has none from an item to its heading (`atk/atkrelationtype.h`). The shell's menu section header uses `Atk.Role.SEPARATOR`, which names nothing.

**Accessible names.** Every element a screen reader reaches has a short name (HIG, <https://developer.gnome.org/hig/guidelines/accessibility.html>). The entry is named "Search", and in the clipboard view by its hint, because St only relates a hint as a description (`src/st/st-entry.c`). A result row, and the header of the action list, has its name label as `label_actor` and a `DESCRIBED_BY` relation to its description and badge, as `ListSearchResult` does. An action row's `label_actor` is its action label. The row's own accessible name stays empty, so the relation is read. Section 5.12 names a tile.

**Actions button.** When its result has more than one action, the selected row ends with a round button, after the text and any badge (owner decision 2026-12-23, issue #229). Every row with several actions keeps its room, so nothing shifts as the selection moves. Other rows keep none. On a tile it stands in the top corner (section 5.12). It has the shell's `button` class, plus an accent ring on hover, because that hover colour nearly matches a selected row.

**Badge.** A command with a state has a label under its tile's name, "On" or "Off" (section 10.1). A result found by its alias has the alias. In a row the badge ends the row and sets no ellipsis. Its minimum width is then its text, and the description shrinks first (an `St.Label` ellipsizes by default). Section 10.1 has its colours.

**Sizes.** Every size is in em, and the box is `popup-width` em wide (section 9.1), and `StIcon` reads `icon-size` as a length (`src/st/st-icon.c`), so the popup scales with the text: `text-scaling-factor` sets Clutter's `font-dpi`, through which St converts em. The HIG asks for few settings and few text sizes (<https://developer.gnome.org/hig/principles.html>, <https://developer.gnome.org/hig/guidelines/typography.html>). So secondary text is smaller, the entry, the preview's name and a card's heading are a little larger, and an answer is large. The heading's size sits between a result's name and the entry (owner decision 2026-12-20, #170). The entry is a plain `StEntry` without the `search-entry` class, which is always dark (`_drawing.scss`).

**Entry icons.** The entry has the overview's search and clear icons (`src/entry.ts`). The clear icon is set only while the entry holds text, because `StEntry` keeps room for a hidden one. Clicking it empties the entry, which shows the empty state (section 5.7).

**Bold match.** The matched part of a name shows in bold. The overview bolds the description and does not fold accents, so Kompas bolds names with its own ranges (`matchRanges` in `src/lib/match.ts`): the start of the name, else the first word start, else the first occurrence, as ranking does (section 6.1). A match on another field, a window's app name or a command's English name bolds nothing. Provider terms stay whole. `set_markup` keeps the label's `text` the plain name for screen readers.

**High contrast.** The description is not dimmed, and the names of rows are bold, as the shell's `.list-search-result-title` is. A row's match is then underlined too, and a tile keeps bold for the match alone. Extension stylesheets have no high-contrast variant, so Kompas reads `St.Settings.get().high_contrast` and sets the class `kompas-high-contrast` on the box, on open and on `notify::high-contrast` (section 4.3). For the same reason `getStyleVariant()` sets `kompas-light` on open and on `notify::color-scheme`.

**Direction.** Each one-sided padding or margin in `stylesheet.css` is an `:ltr` and `:rtl` pair, as in the shell's `_popovers.scss`.

### 5.3 Position

The popup sits horizontally centred in the upper third of the monitor you work on (issue #308). Kompas chooses the monitor each time the popup opens, before the grab moves the key focus:

1. While the overview is open or opening, the primary monitor, where the overview has its own search. `Main.overview.visibleTarget` tells, because `visible` stays true until the closing animation ends.
2. Else the monitor of `global.display.focus_window`.
3. When no window has the focus or `get_monitor()` gives -1, the one with the pointer (`global.display.get_current_monitor()`).

An index that `Main.layoutManager.monitors` does not hold gives the primary monitor. Without any monitor the popup does not open. While it is open, the popup listens to `monitors-changed`, chooses again by the same rule and moves.

Every size that depends on a monitor (sections 5.9 and 5.10) uses this one. The OSD of an action (sections 7.2 and 10.1) shows on the popup's monitor, and after a hotkey on the one the rule gives.

The top edge of the box with the entry sits at one sixth of the monitor height. It is a fixed position, because St resets margins from the theme. The entry keeps its position and the results grow downward.

**Height.** The popup ends above the bottom of the monitor's work area, whatever `list-rows` asks for. The list gets the room below the entry as its `max-height`, at least one unit, and scrolls with the selected row in view (section 8.1) (`src/popup-layout.ts`, `src/lib/size.ts`). The height is computed before the allocation, so the first frame fits. The preview pane ends where that room does, and gives its picture less than half of a low room, so the name and details show. Kompas sets the height itself, because a stylesheet `height` is a minimum too (`src/st/st-theme-node.c`).

Ground: `_monitorsChanged` in `js/ui/layout.js` and `OsdWindowManager.showOne` in `js/ui/osdWindow.js` (tag 51.2). `meta_display_get_current_monitor` in `src/core/display.c` and `meta_window_get_monitor` in `src/core/window.c` (Mutter 51.2). The shell's own dialogs open on the pointer's monitor (`js/ui/modalDialog.js`). Following the focused window first is Kompas's own choice, because you open Kompas from the keyboard.

### 5.4 Shortcut

The shortcut is the GSettings key `kompas-toggle` with the default `['<Super>k']` (owner decision 2027-01-02). No schema default of GNOME uses it. Kompas registers it with `Main.wm.addKeybinding(name, settings, flags, modes, handler)` and `Meta.KeyBindingFlags.IGNORE_AUTOREPEAT`, so holding the key toggles the popup once.

`modes` is `Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP`. The shell blocks a binding unless its modes include the current `Main.actionMode`. `POPUP` is the mode the open popup sets (section 5.5), which lets the same shortcut close it.

The binding name is global to the compositor, so it carries the `kompas-` prefix. `addKeybinding` returns `Meta.KeyBindingAction.NONE` when the name is already registered. Kompas then logs the failure and runs without a shortcut.

**Clashes.** Mutter accepts two bindings with different names on the same keystroke and reports nothing, so Kompas checks for a clash itself. The clash matters because it is silent:

- gnome-settings-daemon grabs its media keys and custom shortcuts through the shell's `GrabAccelerators`, which ends in `meta_display_grab_accelerator`. That function refuses a keystroke that a keybinding holds, so a custom shortcut set after Kompas has its key never fires.
- When the grab came first, or between two keybindings, both sit in Mutter's binding table. `reload_combos` indexes them in hash order, and `index_binding` lets the one indexed last take the keystroke. So which one wins is not defined and can change at any rebuild.

Kompas checks three sets:

1. **GNOME's own shortcuts**, the schemas and custom shortcuts of section 9.2, compared with its normalising rules (`src/lib/accelerator.ts`). Kompas opens each installed schema once in `enable()`. It checks again on the `changed` signal of each schema, of each custom shortcut and of its own keys, `kompas-toggle` and the hotkey slots (section 10.10). A change of `custom-keybindings` reopens the custom shortcuts. Each of its keys is also compared with its earlier ones.
2. **Extensions.** On `enable()` and on each `extension-state-changed` signal of `Main.extensionManager`, Kompas reads the keybindings of every active extension (`ExtensionShortcuts` in `src/shortcuts.ts`, picked by `src/lib/extensions.ts`).
3. **Apps' portal shortcuts** (`PortalShortcuts` in `src/shortcuts.ts`, read by `src/lib/portal.ts`), which section 9.2 describes.

Each clash is logged once per `enable()`: the accelerator, Kompas's key and the holder. The holder is a schema id and key, `custom shortcut` and the last part of its path, `extension <uuid>` or `app <app id> shortcut <shortcut id>`. An extension is logged once per uuid, and two of its keys on the same keystroke give one line. A custom shortcut's name and command, and a portal shortcut's description, are never logged, because a person or an app wrote them. The shell shows no notification; the preferences window shows the clash.

**Reading.** `src/shortcut-sources.ts` opens the schemas and imports only Gio and GLib, so the preferences window reads the same bindings with the same code. For an extension, Kompas keeps each `ACTIVE` one with a `settings-schema`, opens that schema as `getSettings()` does and reads all its `as` and `s` keys. A schema that cannot be opened is logged once as `cannot read the settings schema of extension <uuid>`, without the GLib message, which carries the extension's path. For a portal shortcut, an app id whose path GSettings would refuse is skipped, because the app wrote it.

The portal clash goes both ways. When Kompas binds first, xdg-desktop-portal-gnome still answers the app with success, and the app's shortcut never fires. When the app binds first, either may win.

Ground: `js/ui/windowManager.js`, which also registers the shell's keybindings with `IGNORE_AUTOREPEAT`, `js/ui/shellDBus.js`, `js/ui/extensionSystem.js`, `js/misc/extensionUtils.js` and `js/extensions/sharedInternals.js` (tag 51.2); `src/core/prefs.c` and `src/core/keybindings.c` (Mutter 51.2). `ExtensionState.ACTIVE` is 1, and Kompas compares the number because `@girs/gnome-shell` 51.0.1 names the member `ENABLED`.

### 5.5 Opening and closing

The popup closes on Escape, on the shortcut pressed again, and on a click outside it. Its root is a reactive actor that covers the monitor. A button press on it outside the box closes the popup; Kompas compares the press with the box's transformed extents, so the entry and the box padding keep it open. Losing key focus to an actor outside the popup also closes it, with one exception: Kompas takes the focus back from the overview.

**The overview.** The shortcut works while the overview animates in or out. The overview takes the key focus on the last frame of that animation (`ControlsManager._update`). Under the popup's grab that actor gets no keys, but closing would take the popup away a moment after it opened, with the typed letters. So when the focus moves inside `Main.layoutManager.overviewGroup`, the focus handler gives it to the entry again, in the same call. The grab keeps your pointer and keys out of the overview, so such a focus move is the shell's own doing. The handler runs once more for the entry and does nothing then, so this exception to section 4.4 cannot loop. Kompas reads `overviewGroup` and changes nothing in the overview. The shortcut cannot open the popup during the startup animation, because `_filterKeybinding` blocks every keybinding until `startup-complete`.

**The grab.** While open, the popup holds `Main.pushModal(root, {actionMode: Shell.ActionMode.POPUP})`. The default mode `NONE` would block every global keybinding, the shortcut included. `popModal` throws on a grab that is already popped, and `pushModal` pops the grab itself when the actor is destroyed. So Kompas clears its grab field before it pops, and pops only when the field is set. `pushModal` focuses the actor it gets, so the entry calls `grab_key_focus()` after the push.

Closing without a result restores the previous key focus, which `popModal` and Mutter do. Kompas stores no window to refocus. When a result activates a window, that window gets the focus.

**The context menu.** The entry has the shell's own menu (`ShellEntry.addContextMenu`), as the overview's entry and the run dialog do. Its actor sits in `Main.uiGroup`, outside the popup's root, and its manager takes a grab of its own, which stacks above Kompas's and moves the key focus into the menu. So:

- Kompas's focus handler counts a focus inside the open menu as the popup's own.
- It also ignores a null focus while the menu is open, which a menu closing without animation leaves for a moment.
- The menu's grab passes `POPUP` too, so the shortcut still works while it is open.
- `close()` disconnects the focus handler and closes the menu without animation before it pops its own grab, so no grab is left.

The menu is destroyed with the entry. Its actor is named `kompas-entry-menu`, so the leak check of section 13.2 would find it on the stage.

Ground: `js/ui/overviewControls.js`, `js/ui/windowManager.js`, `js/ui/main.js`, `js/ui/modalDialog.js`, `js/ui/shellEntry.js`, `js/ui/popupMenu.js`, `js/ui/boxpointer.js`, `js/ui/environment.js`, `js/ui/searchController.js` and `js/ui/runDialog.js` (tag 51.2). Mutter restores the focus queued during a grab (`src/core/display.c`, Mutter 51.2).

### 5.6 Keyboard and mouse

Up and Down move the selection. Enter runs the default action of the selected result. Tab, the Menu key or Shift+F10 shows its actions (section 7.1). With no row selected (section 10.3), Enter and Tab do nothing, and Down or Up selects the first row. Section 5.12 has the keys along the row of icons.

**Pages.** Page Up and Page Down, the keypad's too, move by what the list shows at once, at least one line, and among icons keep the column. From the first or last line they go to the first or last result. They work in every list. With Shift, Ctrl, Alt or Super held they go to the entry (`src/lib/selection.ts`).

**Preferences.** Ctrl+, closes the popup and opens the preferences, as the Kompas Preferences command does. Ctrl+? opens them on the list of keys (section 10.10). The HIG lists both (<https://developer.gnome.org/hig/reference/keyboard.html>). Shift is free for them, because `?` needs it on many layouts and Kompas compares the key symbol.

**Ctrl+N and Ctrl+P** do what Down and Up do, in every list (issue #314), with Ctrl alone, whatever Caps Lock says. They follow the letter your layout gives. On a layout without Latin letters, the keys that have N and P on a US layout count, as Mutter does for its shortcuts. The README and the list of keys (section 9.3) name both. Elsewhere Ctrl+N means New and Ctrl+P Print, and the popup has neither.

**The mouse.** A click on a result runs its default action, a secondary click shows its actions, and the wheel scrolls. Moving the pointer over a result row or an action row selects it, so Enter runs the row you see (owner decision 2026-12-20, issue #172). A hover does not scroll the list. A selection key or a hover also makes the row your choice, which late results keep (section 8.1). A heading takes no selection (section 5.11), and Up and Down pass it by.

Only pointer motion selects, so rows that come under a still pointer leave the selection alone. A still pointer can send a motion of 1 px, so a motion selects only once the pointer is more than 2 px from where it was at the last keyboard or list selection (`HOVER_SLOP_PX`).

**The actions button** (section 5.2) takes no key focus, and a screen reader names it "Actions". A click of either button on it shows the actions and never runs the default action. It is a child of the row's `St.Button`, so its click gesture cancels the row's (`clutter-sprite.c` and `clutter-gesture.c`, Mutter 51.2). A press whose button the selection hides moves Mutter's grab to the row, so a press on the button cancels the row's gesture with `fake_release()` (`src/st/st-button.c`).

F9 opens the preview pane (section 5.9). F10 without Shift passes through to the shell.

The entry holds at most 4,096 characters, because each change is matched on the shell's main thread. A longer paste is cut. The view of a script that asks for text holds one character more (section 10.13).

### 5.7 Empty state

The setting `empty-state` (section 9.1) controls what the popup shows before you type:

- `recent`: the last 5 picks (section 8.4), the default;
- `nothing`: only the entry;
- `favourites`: the apps pinned in the dash.

A query that folds and trims to nothing (section 6.1) counts as no query. `EmptyStateList` (`src/empty-state-list.ts`) gives `CombinedSource` the ids to list, and the engine resolves each through the sources' `resolve(id)` (section 6.4). The engine still passes the empty query to every source, so a provider query for older terms is cancelled.

The listed results stand as search results do (section 5.10): apps and commands as icons in the order of the list, and each other result in the card of its source. Icons wrap to more lines when one is too short (section 5.12). Kompas reads the setting each time it shows the empty state, so a change applies at the next opening. A recent command shows its present state and follows a change while the popup is open. An empty state that throws is logged as `empty state failed` and lists nothing.

**Favourites.** Kompas reads `favorite-apps` of `org.gnome.shell` with its own `Gio.Settings`, looks each id up with `Shell.AppSystem.lookup_app` and drops ids that return null, as the shell does. An id given twice shows once. It also drops an app that `should_show()` hides, as the app search does (section 6.1). It leaves out the parental controls filter that follows, because that manager is internal. Favourites show in dash order, all of them. Kompas does not import `js/ui/appFavorites.js`, which is internal.

Ground: `reload()` in `js/ui/appFavorites.js` reads `favorite-apps` and drops unknown ids and what `shouldShowApp()` refuses. `shouldShowApp()` in `js/misc/parentalControlsManager.js` returns false first when `should_show()` is false (tag 51.2).

### 5.8 Translations

Kompas is in English, and a Dutch catalogue ships. Every user-visible string goes through gettext with the `gettext-domain` of `metadata.json`. Strings are marked in adapter modules only. The shell's `gettext`, `ngettext` and `pgettext` find the calling extension from the call stack and throw outside an extension. So the plain modules of section 3.3 return values and the adapters turn them into text. The extension imports the functions from `resource:///org/gnome/shell/extensions/extension.js`, and `prefs.js` from `resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js`.

`make pot` extracts the template `po/kompas@sophiedkk.github.io.pot` from the TypeScript sources with xgettext, which reads TypeScript from gettext 0.24 on. A catalogue is `po/<language>.po`. `make pack` passes `--podir`, so the extensions tool compiles each catalogue into `locale/<language>/LC_MESSAGES/` in the zip. The tool resolves `--podir` against `dist/`, so the Makefile passes an absolute path. `scripts/checks/pot.fish` fails when the template differs from a fresh extraction, or when a catalogue does not compile or misses a message. CI runs it in the Fedora container.

Ground: <https://gjs.guide/extensions/development/translations.html>, the `gettext` exports in `js/extensions/extension.js` and `js/extensions/sharedInternals.js`, and `extension_pack_add_locales` in `subprojects/extensions-tool/src/command-pack.c` (tag 51.2).

### 5.9 Preview pane

A pane beside the result list shows more about the selected result. It is closed each time the popup opens, so the popup stays small until you ask for it (owner decision 2026-12-24, issue #21).

**Keys and mouse.** F9 opens and closes the pane, the HIG's key for a side pane (<https://developer.gnome.org/hig/reference/keyboard.html>), on the results and in the action list. With Shift, Ctrl, Alt or Super held it does nothing. Some results also have the action Show Preview, or Hide Preview while the pane is open (section 7.4). The popup runs it itself: no paste session, no hidden overview, no recorded pick.

**What it shows.** The pane follows the selection. In the action list it shows the result whose actions are listed. When a late result changes the selection, the pane follows. When the selected result keeps its id, a file is not read again, because the engine wraps results anew on each search.

| Result | Pane |
| --- | --- |
| A `file:` result of the Files provider | The thumbnail, the first lines of a text file, or else the result's icon; the name; the type; the size, or a folder's number of items; when it last changed; the folder; for a folder the names of its first items |
| An app | The icon, name and description; the titles of its open windows |
| Any other result | The icon, name and description |
| The web search row | Nothing: the pane would repeat the row |
| A typed address or path (section 10.16) | Nothing: the pane would repeat the row |
| No row selected | No pane, once no provider is searching |

Section 5.13 has how the pane gets thumbnails, text, folder contents and window titles. A window shows its app's icon, because a live window picture needs a clone of the window's actor, which is work of its own.

**Reading a file.** The icon and name show at once. After the selection rests for 100 ms, Kompas reads the file's facts asynchronously, taking the type from the name, so no file is opened. A new selection, closing the pane and closing the popup cancel the read, and an answer for an earlier selection is dropped. A read that fails keeps the icon and name, shows "File not available" in place of the details, and logs the GLib error domain and code only. On a network folder that hangs, the details stay empty. A result of another scheme, such as `sftp:`, is treated as any other result.

**The thumbnail.** Kompas uses `thumbnail::path` only while `thumbnail::is-valid` is true, because GLib also gives the path of an outdated one. The image is decoded in a thread, in its own proportions and never enlarged. A broken image leaves the icon. `St.TextureCache` is not used: it reports no decode error, and it keeps a file monitor per image until the shell ends, against section 4.1.

**Nothing to show.** With no row selected, such as under "No results" or in an empty clipboard view, or with the web search row selected, the pane takes no room. While a provider is still searching, a pane that shows keeps its room, empty, so it does not flicker as you type. The box keeps the pane's width, so the entry stays put.

**Size.** The list and the pane share a horizontal box below the entry, so a right-to-left layout mirrors them. The pane widens the box, so the list keeps its width. A file and a copied image have a taller picture area than a result that shows an icon alone (section 5.3 limits both). The box is never wider than 90% of the popup's monitor, padding included. When that limit applies, as with Large Text, the list gives way down to 14em, which has room for the start of a name, and then the pane, down to 6em.

**Screen readers.** The pane takes no key focus. Its details are one label, and while the pane is open the selected row has a `DESCRIBED_BY` relation to it (section 5.2). The relation goes when the selection moves or the pane closes.

Type, size and time follow the locale, the time in local time. Section 6.5 says how names and missing dates show.

Ground: `get_thumbnail_attributes` in `gio/glocalfileinfo.c`, `g_file_real_query_info_async` in `gio/gfile.c` and `gio/gfileinfo.c` (GLib 2.90.2). `ensure_monitor_for_file` in `src/st/st-texture-cache.c` and the widths in `src/st/st-theme-node.c` (GNOME Shell 51.2). <https://docs.gtk.org/gdk-pixbuf/ctor.Pixbuf.new_from_stream_at_scale.html>.

### 5.10 Cards

Results follow the layout of the overview's search (owner decision 2026-12-24, issue #274): a card per group with its heading on the side.

**The order.** The list holds these parts, from top to bottom, and leaves out an empty one:

1. The result found by its alias (section 10.10) when it is a quick link, a snippet or a script, or an answer (section 10.6), in a card without a heading.
2. The *row part*: apps and commands, as the row of icons of section 5.12, with no card behind it. It goes above part 1 when its first result was found by its alias, so an alias still wins over an answer.
3. The cards Quick Links, Snippets, Scripts (section 10.13) and Windows.
4. A card for each search provider, in the order of section 6.3.
5. The web search row (section 10.3), in a card headed Web.

The engine looks at no result's kind: each result says where it goes (section 6.4). Each source cuts its own card.

**A card** is a horizontal box: the heading at the top of its side, and the group's rows beside it. The heading's icon lines up with the row icons of a card without a heading and with the search icon. The Quick Links, Snippets, Windows and Web cards have a symbolic icon of their own.

The background is a translucent neutral grey of Kompas's own, so it shows in the dark, light and high contrast styles; high contrast adds a border. The shell's class `search-section-content` does not fit: its colours are dark in every style and nearly equal to the popup's own dark background (`_colors.scss`).

**A row** in a card is one line: the icon, the name, the description, any badge and the actions button. The description has the size of the name (section 5.2) and is cut off before the name is. The action list (section 7.1) keeps its own rows of two lines and takes the place of all parts. An answer keeps its large text and its line for what you typed (section 10.6), so its row is taller.

**The clipboard view** (section 10.12) is one card without a heading, because the entry's hint names the view. The time since the copy is the description, and a thumbnail takes the place of the icon.

**Ranking.** The history promotes within the row part and within each card (section 8.1), so a picked window rises inside its card and never above the apps. Quick Links, Snippets, Scripts and Windows show at most 5 results each, as a provider does, while `!` and `;` list all. A source cuts before the history promotes, so a picked result beyond those 5 does not rise into the card.

**Windows** have a card of their own. Enter on a running app switches to one of its windows: one on the active workspace first, then the last used (`shell_app_compare_windows`, `src/shell-app.c`). A window found by its title is selected when nothing stands above its card.

**Size.** The default of `popup-width` is 48em, to make room for the headings. `list-rows` counts units of list height (section 5.3 limits it). The *list width* is the box's width after the 90% limit, without padding and pane (section 5.9). It is computed from the settings, never read from an allocation, on open, on F9 and on `monitors-changed`, and it decides how many icons fit a line (section 5.12). Below 35em of list width a card is a vertical box: the heading is one small bold line with the name and the count, above rows that take the whole width. Its accessible name stays (section 5.15).

**The Web card** holds the web search row under the heading "Web". No app stands behind it, so the heading is no button and has no arrow or count. The row thus starts where the results of the other cards do, also while no other card is listed (owner decision 2027-01-01, issue #299).

**Late results.** A card is added, changed or removed in place, and a row whose result object did not change keeps its actor (section 6.4). The rules of section 8.1 for the selection and the scroll position hold. When you select the first row of a card, its card's top edge scrolls into view, and an icon in the first line scrolls to the top. Any other change scrolls just enough to show the selected row.

### 5.11 Headings that open the app

A click on a provider's heading opens its app with the same search, as in the overview (owner decision 2026-12-24, issue #276).

**The call.** Kompas calls `LaunchSearch(terms, timestamp)` on the provider with the terms the card's results answer, then closes the popup and hides the overview. Nothing is recorded, because no result was picked.

The call keeps D-Bus's default timeout in place of the 5 seconds of section 6.3, because the app may still have to start. Its cancellable ends on `disable()`, because the query's ends as the popup closes. A failure logs the desktop id, the method and the D-Bus error name, never the terms, and shows the OSD "Could not open" with the app's name. After a timeout only the log line follows, as the window can still appear.

**Files.** The Files card can hold results of the file index (section 6.5). The heading still calls the Files provider, which searches in its own way, so its window can list other files than the card. Nautilus opens a new window with the terms filled in and ignores the timestamp (`handle_launch_search`), so Mutter's rules decide whether it gets the focus.

**The keyboard.** A heading takes no selection, so the arrow keys keep to the results. The actions of each result in the card end with Search in and the app's name, `launch-search`, which does the same and is not recorded. So every provider result has more than one action and shows the actions button (section 5.2).

**The count.** Under the name, the heading shows how many results the app has beyond the ones listed: "12 more". It is the length of the provider's result set minus the ids Kompas asked the metas of, as in `setMoreCount`. The file index returns no total, so Kompas asks it for one row more than it lists, and shows "More" when that row exists. `Answer` (section 6.4) carries the terms and the count per card. The heading is updated apart from the rows, because the count can change while every row stays the same, and a click reads the terms it holds then.

**Look.** The heading is an `St.Button` without key focus. It ends in an arrow, which tells it from a plain heading without a pointer. The headings of Windows, Quick Links and Snippets have no app behind them: they are plain boxes, and a click does nothing. A secondary click on any heading does nothing.

Ground: `LaunchSearch` in `data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml`, `launchSearch` in `js/ui/remoteSearch.js`, and the `clicked` handler and `setMoreCount` in `js/ui/search.js` (tag 51.2). `handle_launch_search` in `src/nautilus-shell-search-provider.c` (Nautilus 51.2).

### 5.12 Icon row

Apps and commands stand in one centred row of icons above the cards (owner decision 2026-12-24, issue #277). The overview does the same with apps and the system actions (`AppSearchProvider`, `js/ui/appDisplay.js`, tag 51.2).

**What it holds.** The results with the position `row`, apps before commands on a tie, promoted by the pick history and then cut to one row. A row holds as many tiles as fit the list width of section 5.10, at least 1 and at most 6, as `maxResults` in the overview. The width decides, so no setting does. An app or a command found by its alias (section 10.10) comes first and counts as one of them. When F9 or another monitor makes the row shorter and the selected icon drops out, the last icon is selected.

**A tile** is the icon, the name below it on up to three lines with the match in bold, and below that the badge, when there is one: On or Off for a command, or the alias. Tiles without a badge keep no room for one, unless another tile in the row has one. A long alias is cut off. The description does not show; the preview pane (section 5.9) has it. Six tiles fit the default width. The tiles shrink when the line is narrower than they are.

**Selection** follows the order of section 5.10, so the first icon is selected at the start, unless an answer stands above it. A late result changes that only as section 8.1 allows.

**Keys.** The text cursor stays in the entry, so you can always type on.

| Key | On an icon | On a result in a card |
| --- | --- | --- |
| Right | The next icon, while the text cursor is at the end of the text | Moves the text cursor |
| Left | The previous icon, while the text cursor is at the end; on the first icon it moves the text cursor | Moves the text cursor |
| Down | The first result below the icons; nothing without one | The next result |
| Up | The result above the icons, if any | The previous result; from the first one below the icons, the icon you left, else the first icon |

Right and Left swap in a right-to-left layout. With text selected, or with Shift, Ctrl, Alt or Super held, both always go to the entry. "At the end" is a `cursor_position` of -1 or of the text's length. The overview has the same rule for its first step to the right (`_onKeyPress` in `js/ui/searchController.js`, tag 51.2). The keypad's arrow keys count as well. The icon you left is kept by its result id until the query changes. When it is no longer listed, or you came to the card with the mouse, Up goes to the first icon. The rules are a pure function in `src/lib/`.

**Mouse.** A click, a secondary click, Ctrl and the hover work as on a row (section 5.6). The selected tile shows the actions button (section 5.2) in the top corner at the end side, which the icon leaves free. The button is a descendant of the tile, so those click rules hold.

**Empty state** (section 5.7). `recent` shows its apps and commands as icons and the rest in their cards. `favourites` shows every pinned app. Both wrap to more rows of icons when one is too short. Down and Up then move to the icon below or above in the same column, or the last one of a shorter row.

**Screen readers.** A tile sets `label_actor` to its name and a `DESCRIBED_BY` relation to its badge. The description a row would show is the description of the tile's accessible object, because a hidden label loses the state `ATK_STATE_VISIBLE` (`clutter-actor.c`, Mutter 51.2). The manual test round checks that Orca reads both.

### 5.13 What the preview pane reads

The pane of section 5.9 shows a file's content, so it tells more than the row (owner decision 2026-12-25, after the v0.6.0 test round). Everything here starts after the details of section 5.9 are read, uses the same cancellable, and is dropped with it. A thumbnailer run is the exception, as it can serve a later selection of its file. Text, names and titles never reach the log.

**Making a thumbnail.** GNOME makes a thumbnail when Files shows a folder, so most files have none. When `thumbnail::is-valid` is not true, Kompas asks `GnomeDesktop.DesktopThumbnailFactory`, as Files does. It respects the settings that turn thumbnailers off and refuses a file that failed before. The thumbnailer runs in a Bubblewrap sandbox without network, so the shell process decodes no unknown file. The result is stored in the shared cache for Files, and a failure too, so it is not tried again until the file changes. A cancelled run is no failure.

A file changed less than 3 seconds ago may still be being written, so Kompas shows its thumbnail but saves neither it nor a failure, which would count as current for the final file. Nautilus waits the same 3 seconds (`THUMBNAIL_CREATION_DELAY_SECS`). A time in the future counts as old, so a wrong clock does not stop saving.

A thumbnailer has no time limit and cannot be stopped. So at most two run at once, and one that hangs does not stop the others. A further one waits for a place, and the wait ends without a start when the selection moves on. A file asked for again joins its run or wait, so one slow file cannot hold both places. After `disable()` a running thumbnailer can end in its thread, and nothing is shown or saved.

**Text.** A regular file of type `text/plain` or a subtype shows its first lines in place of the icon, in a monospace font. A thumbnail wins over text. Kompas reads the first 4 KiB, decodes them as UTF-8 and shows the whole lines that fit, at most 16. A file with a NUL byte, with text that is not UTF-8, or without any visible character keeps its icon.

**A folder.** Kompas reads at most 1,000 entries, and hidden ones don't count. The number of items takes the place of the size, as "More than 1,000 items" when the read stopped early. Below the details come the names of the first eight, folders first, then in the order of your language.

**An app's windows.** Below the description come the number of open windows and the titles of the first eight, the most recently used first. They are the windows section 6.2 lists for that app, on every workspace. They are read when the pane shows the app and don't change while it stays selected. An app without windows shows nothing here.

**Screen readers.** The names and titles are one more label, and the selected row has the `DESCRIBED_BY` relation to it too (section 5.9). A text file's lines are left out, because Orca would read them on every step through the list.

**Failure.** A failed read keeps what the pane shows already and logs the GLib error domain and code only.

Ground: `src/nautilus-thumbnails.c` (Nautilus 51.2), `gnome-desktop-thumbnail-script.c` (gnome-desktop 51.0).

### 5.14 Composing text

While you compose a word with an input method (`clutter_text.has_preedit()`), the popup passes every key on, so the input method gets it (issue #262). A key the input method does not want comes back with `FLAG_INPUT_METHOD`, and the popup acts on that one. Two cases stay uncovered: a candidate window with no text in the entry, and a key pressed before the input method answered the one before.

Closing while you compose needs one step more. The entry's reset of the word grabs the focus back and leaves the text marked as focused, so the next opening could not focus it. `close()` therefore focuses the text once more before it moves the focus away. The overview taking the focus (section 5.5) does the same, so Kompas takes it back with `global.stage.set_key_focus` on the text, which ignores the mark.

Ground: `clutter_key_controller_handle_event` in `clutter-key-controller.c`, `clutter_input_method_notify_key_event` and `clutter_text_input_focus_set_preedit_text` in `clutter-text.c` (Mutter 51.2), and `js/ui/searchController.js` (tag 51.2). What the popup does with the keys is Kompas's own, not a Clutter rule.

### 5.15 Screen readers

Orca reads the popup through ATK. What follows adds to the names of section 5.2.

**The popup** is named "Kompas" and keeps the role of a panel. Orca's script for GNOME Shell speaks every label that changes inside a dialog (`scripts/apps/gnome-shell/script.py`, Orca 51.2), and the list changes as you type.

**Announcements.** The status line (section 8.1) is read when it appears or its text changes; hiding it while a new query's providers are searched does not count. A view's hint (sections 10.12 and 10.13) is read when the view opens. The box emits Atk's `notification` signal, which Orca reads out (`atk-adaptor/event.c`, at-spi2-core 2.62.2; `scripts/default.py`, Orca 51.2). A hint and a status line due together go in one announcement, because Orca drops a second event within a tenth of a second (`event_manager.py`). Nothing is said before the entry has the key focus, so reading the focus does not cut it off. The text is never logged, because a hint is a script's.

**Cards.** A card with a heading has the role `Atk.Role.GROUPING` and the heading's name, so Orca says it when the selection enters the card (`speech_generator.py`). It passes over a grouping without a name. The heading's accessible name adds the count of what the card leaves out, such as "Snippets, 3 more", because labels inside a heading are not read for it.

Orca's behaviour was read in its source. What you hear needs a person with Orca to confirm.

## 6. Query engine and result sources

### 6.1 Apps

App results come from `Shell.AppSystem` and the apps' `Gio.AppInfo`, a `GioUnix.DesktopAppInfo` for a desktop file, which gives the keywords and generic name. `get_installed()` returns every app, so the adapter keeps one only when `appInfo.should_show()` is true. That excludes `NoDisplay=true` and applies `OnlyShowIn` and `NotShowIn` against `XDG_CURRENT_DESKTOP`. A `Hidden=true` file counts as deleted. Parental controls are not applied.

**What matches.** Typed text matches the app's name, keywords, generic name and program name. The generic name is the desktop file's `GenericName` (`get_generic_name()`), so "browser" finds a browser that lists no such keyword. The program name comes from the `Exec` command line (`get_commandline()`), split by the quoting rules of the Desktop Entry Specification, section 7. It is the basename of the first argument, looking through two wrappers:

- `env`: its options, with the values of `-u` and `-C`, and its `NAME=value` assignments are skipped. `env -S` gives no program name.
- `flatpak run`: the program is the value of `--command=`.

A Flatpak app without `--command=` and a shell (`sh`, `bash`, `dash`, `zsh`, `fish`) have no program name, because `flatpak` or `sh` would match every such app. `get_executable()` is not used: for a Flatpak app it returns `flatpak`, and GIO says it is for debugging or labelling.

**Ranking.** Names, keywords, generic names, program names and the query are lowercased and stripped of accents (Unicode NFD without combining marks), and the query is trimmed. An empty query returns nothing. An app that holds the whole query ranks by its best match, from first to last:

1. the name starts with the query;
2. a word of the name starts with it;
3. the name contains it;
4. a keyword contains it;
5. the generic name contains it;
6. the program name contains it.

The generic name ranks right after the keywords, as in GLib's app search.

**Word by word.** Kompas splits a query at white space, and a repeated word counts once. An app that does not hold the whole query of two or more typed words matches when it holds every word, in any order. Such an app ranks after every whole match: first when each word starts a word of the name, then when the name contains each word, then when each word is in the name, a keyword, the generic name or the program name. `rankNamed` and the commands follow the same rule with the fields they have, so a word match of an app and one of a command share a rank (section 8.1). A query of one word matches only as a whole. In a name without the whole query, each word the name holds is bold at its best place, and overlapping ranges are one. A search provider's terms are marked only as one whole text, because the provider matches its own way.

GLib's app search differs: it also splits at punctuation, matches transliterations and ranks an app by its weakest word. Kompas puts a whole match first, splits at white space only, and sorts a rank by use and then by name.

Apps of the same rank sort by use (section 6.6), then by folded name and id, so the order is deterministic. The row of icons shows the first of them (section 5.12). The adapter activates an app with `Shell.App.activate()`, which launches a stopped app and raises the newest window of a running one. It rebuilds its list on `installed-changed` of `Shell.AppSystem`.

Ground: `src/shell-app-system.c` and `src/shell-app.c` (GNOME Shell 51.2), and `gio/gdesktopappinfo.c` (GLib 2.90.2), where `desktop_key_match_category` gives `Keywords` 3 and `GenericName` 4. The Desktop Entry Specification, sections 6 and 7. <https://docs.gtk.org/gio/type_func.AppInfo.get_all.html>, <https://docs.gtk.org/gio/method.AppInfo.get_executable.html>, <https://docs.gtk.org/glib/func.str_tokenize_and_fold.html>, flatpak-run(1) and env(1).

### 6.2 Windows

Open windows are results, so part of a window title, or the name of the owning app, switches to that window. Matching on the app matters for windows whose title names no app, such as a terminal whose title is its prompt. For the same reason the description of a window row is the app's name, where COSMIC's launcher shows the app's comment (section 5.2). Matching windows stand in the Windows card (section 5.10), which lists at most 5. Activating a window on another workspace moves there.

**Listing.** The adapter calls `get_tab_list(Meta.TabList.NORMAL_ALL, null)` on each search, so it connects no signal. As the window switcher does, it replaces an attached dialog with its parent and drops windows with `skip_taskbar`, duplicates and windows without a title.

`Shell.WindowTracker.get_default().get_window_app(window)` gives the owning app, or null. A window-backed app (one without a desktop file) counts as no app, because its id never appears among the app results and its name is only the window's `WM_CLASS`. For any other app, `get_app_info()` supplies the app name, keywords and generic name used for matching. The result shows the window title, the app name as its description and the app's icon.

A window result has the id `window:` followed by `window.get_id()`. That ends in digits and a desktop id ends in `.desktop`, so the two never collide.

**Matching.** Typed text matches the title, the app's name, keywords and generic name, folded as in section 6.1. A window without an app matches on its title only. An empty query returns nothing. A window ranks by its best match: the title starts with the query, a word of the title starts with it, the title contains it, the app name contains it, an app keyword contains it, the generic name contains it. A title match comes first, so part of a title picks one window among an app's. A window that does not hold the whole query matches word by word as an app does (section 6.1), and ranks after those. Windows of the same rank keep their most-recently-used order, then sort by id.

**Activating.** Kompas looks the window up again by id, because it may have closed. It switches to another workspace with `workspace.activate_with_focus`, because `window.activate()` switches only for a non-zero time. It does not use `Main.activateWindow`, which also hides the overview.

Ground: `js/ui/main.js` and `js/ui/altTab.js` (tag 51.2); `src/core/display.c` and `src/core/window.c` (Mutter 51.2); `src/shell-window-tracker.c` and `src/shell-app.c`. `Name` and `Keywords` in the Desktop Entry Specification, section 6.

### 6.3 Search providers

Kompas has its own D-Bus client for `org.gnome.Shell.SearchProvider2`. It does not import GNOME Shell's `js/ui/remoteSearch.js`, because internal modules can change between releases without notice.

**1. Discover.** Read every file in the `gnome-shell/search-providers` folder of each directory in `GLib.get_system_data_dirs()`, and keep those with the group `Shell Search Provider`. The user data directory is not scanned, as in the shell. The group has `DesktopId`, `BusName`, `ObjectPath`, and optionally `Version` (default 1), `AutoStart` and `DefaultDisabled`. Kompas skips:

- a provider whose `GioUnix.DesktopAppInfo` is null or whose `should_show()` is false;
- a second provider with an `ObjectPath` already seen, so the first data directory wins;
- a provider with the desktop id of Files and a bus name other than `org.gnome.Nautilus`, because the Files provider gets the paths of the file index (section 6.5);
- a provider that is not version 2; every provider on a stock Fedora 45 GNOME declares `Version=2`.

Kompas holds no proxy. A provider with `AutoStart=false` is called with `NO_AUTO_START`, as the shell does. Providers are discovered on the first search after the popup opens and kept until it closes.

**2. Filter and order** by `org.gnome.desktop.search-providers`. `disable-external` turns all external providers off. A provider is on unless its desktop id is in `disabled`, and one with `DefaultDisabled=true` is on only when it is in `enabled`. Providers in `sort-order` come first, in that order. The rest follow, sorted by app name with `GLib.utf8_collate`.

**3. Query.** Call `GetInitialResultSet`, or `GetSubsearchResultSet` when the new terms refine the previous ones and the provider returned results for those. Then call `GetResultMetas` for at most 5 ids, as the overview does. An id that starts with `special:` is kept within the 5, after the regular ids. A meta without `id` or `name` is dropped. The provider's app name heads its card (section 5.10). The icon comes from `icon`, `gicon` or the deprecated `icon-data`, else the app's icon. Kompas reads `icon-data` because GNOME Characters sends each character only that way, and checks its sizes first (`iconDataFits` in `src/lib/providers.ts`), so malformed data causes no critical warning. The result id is `provider:`, the desktop id, `:` and the provider's own id.

**4. Activate.** Call `ActivateResult(identifier, terms, timestamp)` for the chosen result, then copy the meta's `clipboardText`, if any, as the shell does. Section 5.11 calls `LaunchSearch`. Ctrl changes nothing on a provider result.

**Speed and failure.** A slow provider does not block the others (section 8.1). Kompas calls providers 150 ms after the last keystroke and restarts the wait on each one, so a fast typist sends one query; a new query cancels the calls of the previous one. Each call has a 5 second timeout, shorter than the GDBus default of about 25, so a hung provider does not keep a call open. A failed call logs the desktop id, method and D-Bus error name or GLib domain and code, never the message, which a provider may build from the typed terms.

Ground: `data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml` (tag 51.2) for the interface and its five methods. `js/ui/remoteSearch.js` and `js/ui/search.js`, read as a reference, for the rest. The bus errors are in the D-Bus specification, "Message Bus Messages". The default timeout is <https://docs.gtk.org/gio/property.DBusProxy.g-default-timeout.html>.

### 6.4 The source interface

Each kind of result comes from a source, and each source implements one interface. A new source adds a module and one entry in the list that `extension.ts` hands to `CombinedSource`, the engine. The engine names no concrete source.

- **`name`:** a fixed label for the log when a call throws (section 4.7).
- **`open(changed)`:** the popup opened, before the first search. The source follows its signals and keeps `changed`.
- **`search(query)`** starts a search and drops the one before it. **`answer()`** returns what the source knows now and whether it still waits, without starting work.
- **`near()`:** the near matches of section 6.7. Only apps and commands have it.
- **`resolve(id)`:** the result with that id, or null (section 5.7). Providers (section 8.4) and the web search return null.
- **`close()`:** the popup closed. The source disconnects and drops pending work.

A source calls `changed()` when its answer changed. The engine asks that source only, keeps every other answer, merges again and passes the full list to the popup. So a late provider cannot reorder the apps, though a late answer moves them down one row (section 10.6). While the empty state shows, the engine resolves its ids again instead.

The engine enforces these rules:

- Each opening gets its own `changed`. One from an earlier opening, after `close()` or before the first search does nothing. One that runs inside `open()` or `search()` is not passed on, because the engine reads `answer()` right after.
- Closing can happen at any step of opening (section 4.4). The engine marks itself closed before it closes the sources, and checks that mark before it opens each next source. `close()` is safe to call twice and without an `open`.
- Every call runs through `contained` (section 4.7).
- A source returns the same object for a result that did not change, and the engine wraps each object once to record picks. The popup compares rows by identity, so an unchanged row keeps its actor and a click under way.

Each result says where it goes, its position, so the engine does not look at its kind. `resolve` returns the position too.

- **`row`:** apps and commands, with the match tier of section 6.1. They stand together in the row part, by tier.
- **`card`:** windows, quick links, snippets, scripts, provider results and clipboard items, with the card's id and heading. The cards follow the order of their first result's source, and the rows that `!` and `;` list go in the same cards.
- **`first`:** the answer (section 10.6), or a typed address or path (section 10.16). It stands in a card without a heading above the other parts, outside the cut of the row part, never promoted, and counted as a result.
- **`offered`:** a typed host (section 10.16), in the card headed Web above the web search, never promoted, and counted as a result. Kompas selects it when nothing stands above it, unless the source says that it waits for Down.
- **`last`:** the web search row (section 10.3), in the card headed Web, never promoted, and neither selected by Kompas nor counted as a result. The engine tells the popup how many leading items are results (`matched`).

A result found by its alias (section 10.10) leads the part it would stand in, or the first part for a result of a card. `src/lib/merge.ts` arranges the parts without GNOME imports, and `SearchResults` carries them beside the flat list of items, in the order of the screen.

Which picks are recorded is a rule per action (section 7.1). Destroying a source is not part of the interface: whoever creates it registers its `destroy()` as an undo step (section 4.2).

### 6.5 File index

Kompas finds files by name in GNOME's file index, LocalSearch, and asks the Files app only when the index can't answer (owner decision 2026-12-24, issue #259). The Files app can take seconds.

**Place.** The index is not a source of its own: `ProviderSource` asks it in place of `org.gnome.Nautilus.desktop`. So the card keeps the provider's heading, place, setting, actions and result ids, which are URIs in both cases. With the Files provider off or missing, Kompas does not ask the index. Open still calls the provider's `ActivateResult`, which takes any URI. The delay and the 5 rows are those of section 6.3.

**Connection.** `src/sources/file-index.ts` loads `Tsparql` with `import()` inside a `try`, because a static import of a missing library would stop the extension from loading. It connects to `org.freedesktop.LocalSearch3` on the first file search, keeps one connection until `disable()` and retries a failed one at a later opening. `bus_new_async` ends with a short synchronous read on the main thread, so a service that hangs right there would hang the shell. The service has answered two calls by then and Kompas connects once per `enable()`, so this is accepted. Every other call is asynchronous.

**Query.** One statement per number of words:

- It reads each entry's address, name, modification time and whether it is a folder, from the graph `tracker:FileSystem`, for available data sources only.
- Every typed word must occur in the name, case and accents aside (`tracker:case-fold`, `tracker:unaccent`).
- Names that start with the first word come first, then the most recently changed. At most 6 rows: the 5 the card lists and one that tells there are more (section 5.11).

The words are bound as parameters. `CONTAINS` compiles to SQLite's `GLOB`, so Kompas escapes `*`, `?` and `[`, after bringing each word to NFKD, because `tracker:unaccent` turns a full-width `＊` into `*`. `STRSTARTS` is a range comparison, so the order binds the first word a second time, unescaped. Only the first 8 words count, and a word of combining marks only is ignored, as it would match every name.

**Rows.** The name is the file name, and the description the folder and when the file last changed, such as "~/Documents/Finance · Yesterday", shortened in the middle so the date stays. A missing time, stored as 1970-01-01, shows no date. The icon comes from the name, which reads no file.

A file name can hold any byte but `/` and NUL. Shown names and folders have a space for each line break and control character and lose the characters that change text direction, which could disguise an extension. Ids and copied paths keep the original. A name that is not UTF-8 offers no Copy Path, because `get_path()` throws in GJS.

**When the index can't answer.** Kompas asks the Files provider for the same words when the library or the miner's schema is missing, both index directory lists are empty, a step fails, or there is no complete answer after 2 seconds. The library sets no limit on a query, so Kompas has its own timer. The provider then answers until the popup closes, and the next opening tries the index again. A cancelled search is no failure. The provider stays pending until one of them has answered, so "No results" (section 8.1) does not flash. The log has the GLib error domain and code, never a name, path or typed text.

**Known limits.** The index leaves out hidden files, folders with `.git` or `.nomedia` in them and what you excluded in Settings, and so does Kompas. While the index is being built it returns what it has. When the service stops in the middle of an answer, the library reports a normal end, so that list can be short. Files on removable drives, and the bookmarks and mounted drives that the Files provider also lists, don't appear.

**Tests.** The harness serves an invented in-memory index behind a `Tsparql.EndpointDBus` on its own session bus, with an invented copy of the settings schema.

Ground: `libtinysparql/bus/tracker-bus.c`, `bus/tracker-bus-cursor.c`, `core/tracker-sparql.c` and `common/tracker-parser-libicu.c` (tinysparql 3.12.0); `src/indexer/tracker-indexer-methods.c`, `tracker-indexing-tree.c` and the miner's schema (localsearch 3.12.0). The layout of the index has no stability promise.

### 6.6 Apps by use

Apps of the same rank (section 6.1) stand in the order of how much you use them, and by name when GNOME counts no use (issue #308). The row part thus sorts by the pick history, the rank, the use, the name and the id.

`Shell.AppUsage.get_default().get_most_used()` gives the apps by the time their windows had the focus. Kompas reads the list once per opening and keeps each app's place, so matching asks the shell nothing per app. Commands have no use and keep their order after the apps of their rank. An app's actions found by typing (section 7.5) follow their apps' use. When you turn off application usage in GNOME's privacy settings, the shell counts nothing new and still gives the saved order, and Kompas follows that, as the overview does.

### 6.7 Near matches

A query with one typing mistake, such as "firfox", still finds the app or command (issue #335, owner decision 2027-01-02). Near matches stand in the place of "No results" (section 8.1). They are listed only once the search has settled, with no provider still running, and no source found anything. A typed host that waits and an answer count as a find; the web search row does not. So a good match never moves, files that arrive late never push a near match away, and nothing flickers during one search. A changed query starts anew.

**One mistake** in the whole query counts: a missing, extra or wrong letter, or two neighbouring letters swapped, with the texts folded as in section 6.1. The query needs at least 4 letters and its first letter must be right. It is compared with the beginning of what starts at each word start of the name, so "firfo" and "firfox" find Firefox, and "visaul studio" finds Visual Studio Code.

**What can match** is apps and commands, by name only: a command by its translated and English name. Keywords, descriptions, generic names, windows, quick links, snippets, scripts and an app's own actions are left out. Power commands and Clear Clipboard History are never near matches, so a typo never ends a session or deletes something (`allowsNearMatch` in `src/lib/near.ts` goes by the command's own action).

**The list** shows them as the row of icons (section 5.12), with no letters in bold. A name near at its start stands before one near at a later word. Otherwise they keep the order of section 6.1. The first is selected, the pick history promotes among them, and a pick is recorded as usual.

The rules are in `src/lib/near.ts`. The engine asks for near matches only when it lists nothing else.

## 7. Actions

### 7.1 Default and other actions

Enter runs the default action of the selected result.

| Result | Default | Other actions |
| --- | --- | --- |
| App | Open | New Window, Quit (only while the app runs), sections 7.5 and 10.10 |
| Window | Switch | Close (only when the window can close) |
| Files result | Open | Show in Files, Copy Path, Search in (section 5.11) |
| Command | Turn On or Turn Off, section 10.1 while blocked; else Open, or sections 10.8 and 10.12 | section 10.10 |
| Web search | Open | none |
| Quick link | Open | section 10.10 |
| Snippet | Paste back | Copy, section 10.10 |
| Script | section 10.13 | section 10.13 |
| Answer (section 10.6) | Paste back | Copy, Open in Calculator |
| Clipboard item | section 10.12 | section 10.12 |
| Typed address or path | section 10.16 | section 10.16 |
| Provider result with `clipboardText` (Characters, Calculator) | Paste back or Copy (7.3) | Copy, Search in |
| Any other provider result | Open | Search in (section 5.11) |

Some results also have Show or Hide Preview (section 7.4). The labels use header capitalization, as the HIG asks for menu items (<https://developer.gnome.org/hig/guidelines/writing-style.html>) and the app menu does (`js/ui/appMenu.js`).

**The action list.** Tab, Menu or Shift+F10 replaces the result list in place with the selected result's actions. The result stays as the first row, a header that cannot be selected, above one row per action, default first and selected. One action still opens a list. Enter or a click runs the action. Escape, Tab, Menu, Shift+F10, a click on the header or typing returns to the results with that result selected. A secondary click on a result row, or a click on its actions button (section 5.6), opens the same list. Late results (section 8.1) show after you return.

The list uses Kompas's own rows, because a `PopupMenu`'s grab would sit inside Kompas's modal grab (section 5.5). Clicks swap the rows from an idle callback, so no row is destroyed inside its own `clicked` handler (section 4.4). The header starts with libadwaita's back arrow, which points right in a right-to-left list (owner decision 2026-12-20, issue #156). The whole header is a button named "Back".

**App and window actions.** Quit calls `app.request_quit()`, as the dash's app menu does. That activates the app's exported `app.quit` action, else deletes every window that `can_close()`. Like the dash, Kompas shows Quit only while the app state is `RUNNING`. Close calls `window.delete(global.get_current_time())`, as the overview's close button does, and only when `can_close()` is true. Quit and Close are no pick for the history (section 8.2), because they end what you picked. Nor are a web search, a search through a quick link, an answer or a power command (sections 10.3 and 10.6 to 10.8). A command's action sets the state it names and never toggles (section 10.1).

**Files results** come from the provider `org.gnome.Nautilus.desktop`. Its two extra actions depend on Nautilus using a URI as the result id, which the interface does not promise (ids "may be chosen freely by the provider"). The URIs include `trash:///`, `sftp://` bookmarks and mounts. So Kompas offers the actions only when `GLib.Uri.peek_scheme(id)` finds a scheme, and another id format keeps only Open.

- **Show in Files** calls `ShowItems` on `org.freedesktop.FileManager1`, which Nautilus implements. When the call fails, Kompas logs the D-Bus error name and runs Open.
- **Copy Path** is offered only when the URI has a local path.
- **Open** calls `ActivateResult`.

**Ctrl+Enter**, or a click with Ctrl, opens a new window of a running app that `can_open_new_window()`, as the dash does. Otherwise it activates the app, as Enter does, which is what happens to an app with `SingleMainWindow=true`. On a window result Ctrl changes nothing.

Every action closes the popup, except those it runs itself (sections 5.9 and 10.12). Activating a result also hides the overview, as `Main.activateWindow` does; `Main.overview.hide()` touches no overview actor (section 5.1).

Ground: `js/ui/appMenu.js`, `src/shell-app.c`, `js/ui/windowMenu.js`, `js/ui/windowPreview.js` and `js/ui/appDisplay.js` (tag 51.2). `clutter/clutter/clutter-event.c` (Mutter 51.2). `src/nautilus-shell-search-provider.c`, `data/freedesktop-dbus-interfaces.xml` and `src/nautilus-freedesktop-dbus.c` (Nautilus 51.2). <https://docs.gtk.org/glib/type_func.Uri.peek_scheme.html>, <https://docs.gtk.org/gio/type_func.File.new_for_uri.html> and <https://docs.gtk.org/gio/method.File.get_path.html>. `SingleMainWindow` in the Desktop Entry Specification 1.5, section 6.

### 7.2 Paste back

A provider result with a non-empty `clipboardText` (Calculator and Characters give one) pastes that text into the window that had focus before the popup opened. Paste back is its default action (section 7.1). Calculator's "Open in Calculator" result has none and keeps Open. Section 7.3 names the texts that are only copied. `PasteBack` in `src/paste-back.ts` runs it, with its rules in `src/lib/paste.ts`.

Paste back does not call `ActivateResult`. In both apps that call only copies and shows a "copied" notification, a second write and a notice for text that already appears. Copy follows the shell: `ActivateResult` first, then the `clipboardText` copy, so the app's notification confirms it.

**The sequence.**

1. On open, Kompas stores the focus window and creates a virtual keyboard on the default seat, as the on-screen keyboard does.
2. On Enter or a click it closes the popup, which pops the modal grab.
3. It sets the clipboard. Only the keys must come after it.
4. It waits until the focus window is the stored one, at most 250 ms. The prototype measured 0 ms in more than 60 runs, because `pushModal` moves only the stage key focus.
5. It sends the paste keys with `notify_keyval` and waits after each modifier until the seat state shows it: Ctrl; for a terminal, Shift; then `v`; then the releases. Each wait has a 250 ms limit and polls, as the seat state has no signal. When one runs out, it releases every held key and sends nothing more. A popup over the overview first waits as a hotkey does (section 10.10).
6. Once Ctrl has cleared, Kompas disposes the device. Without a paste it disposes it at once. When a wait ran out it keeps it for `disable()`, and a `disable()` during a paste leaves it to the garbage collector.

**The keystroke** is Ctrl+Shift+V when the focus window's app lists `TerminalEmulator` in its desktop file's `Categories`, otherwise Ctrl+V. The other pairing fails: Ctrl+V in Ptyxis sends only byte 0x16, and Ctrl+Shift+V in a GTK entry sends nothing. Kompas sends the lowercase keysym `v`, because a keysym on a higher shift level makes Mutter press Shift itself (`apply_level_modifiers_in_impl`).

**Disposal.** The device is disposed only after the seat state shows its last key, because `meta_virtual_input_device_native_dispose` clears the input-thread state at once and a queued key event then reads null state (SIGSEGV). In 1000 test pastes, disposing right after the keys or in an idle callback crashed the shell within 50; waiting as in step 5 passed all 1000.

**A seat without a keyboard.** Kompas pastes only when the seat had a keyboard of its own when the popup opened, which step 1 notes. Mutter gives the Wayland seat its keyboard capability only while a keyboard device exists, and the client binds `wl_keyboard` asynchronously. On such a seat, keys from a device created just before the paste were lost in 2 of 3 prototype runs, and creating it at open did not close the race. The shell cannot see whether a client has bound its keyboard, so Kompas sends no keys there. The case is rare: a physical or on-screen keyboard gives the seat a device.

**Fallback.** When the focus window does not return in time, no window had the focus, the seat had no keyboard or the device cannot be created, Kompas sends no keys. The text stays on the clipboard, and Kompas logs the reason without the text. It then shows the shell's OSD on the popup's monitor (section 5.3): "Copied to clipboard", never the text (`showOsd` in `src/osd.ts`, shared with section 10.1). A successful paste, a plain Copy, a paste stopped by a modifier wait and one that `disable()` interrupts show nothing (HIG, do not distract). Kompas cannot detect a paste that an app ignored.

Paste back fits the review guidelines on clipboard access: it runs on Enter, a click or a hotkey you set yourself, ships no shortcut for clipboard data and shares the clipboard with no third party. `metadata.json` says that Kompas copies and pastes the results you choose.

Ground: `js/ui/search.js`, `js/ui/remoteSearch.js`, `js/ui/keyboard.js`, `js/ui/main.js` and `js/ui/osdWindow.js` (tag 51.2). `search-provider/search-provider.vala` (gnome-calculator 51.1) and `src/searchProvider.js` (gnome-characters 51.0). `src/wayland/meta-wayland-seat.c` and `src/backends/native/meta-virtual-input-device-native.c` (Mutter 51.2). <https://developer.gnome.org/hig/principles.html>, the `TerminalEmulator` category in <https://specifications.freedesktop.org/menu/latest/additional-category-registry.html>, and <https://gjs.guide/extensions/review-guidelines/review-guidelines.html>. The measurements are `paste-gtk-entry`, `paste-terminal`, `paste-terminal-ctrl-v`, `paste-no-seat-keyboard`, `settle-needs-free-modifier` and `paste-fallback` in `tests/shell/kompas-test@local/paste-checks.js`.

### 7.3 Provider results

The action runner calls `ActivateResult` for a provider result (section 6.3). When the meta carries `clipboardText`, Kompas copies it after the call, as the shell does, in its own runner, leaving the shell's class alone. Of the actions in section 7.1, Open and Copy make this call. Paste back skips it (section 7.2), Copy Path makes no D-Bus call, and Show in Files calls it only when `ShowItems` fails. `clipboardText` is a shell convention: the interface XML documents only `id`, `name`, `icon`, `gicon`, `icon-data` and `description`.

A text with a line break or another control character (`\p{Cc}`, `\p{Zl}` or `\p{Zp}`) is only copied. The provider chooses the text and the row does not show it, and in a terminal without bracketed paste a line break runs what stands before it. An app in a sandbox could reach your account that way. Your own snippets and clipboard items keep their line breaks, because you wrote or copied them.

### 7.4 Show Preview and keys in the list

**Which results offer Show Preview.** Those where the pane shows more than the row or tile: a `file:` result, an app with a description or a running app, every command (a tile shows no description), a snippet and a clipboard item. A window, a quick link, an answer and any other provider result offer none, because the pane repeats their row; it can show a long line in full. Every result that offers it has other actions, so no result gets an actions button for the preview alone. It is the last of the result's own actions. On a Files result, Search in ends the list (section 5.11), and Forget Picks comes after everything (section 8.5).

**Keys in the list.** An action that a key runs shows that key at the end of its row, dimmed: F9 beside Show or Hide Preview, and Ctrl+Enter beside New Window. In the list, Ctrl+Enter runs New Window whichever row is selected, and acts as Enter without one. A screen reader reads the key as the row's description. libadwaita draws a menu item's shortcut this way; the shell's menus show none.

### 7.5 An app's own actions

A desktop file can name actions of the app, such as New Private Window (issue #309). An app's action list shows: Open, New Window, the app's own actions, Quit, then Kompas's other actions (section 10.10). At most 8 of the app's own are listed, in the order of its desktop file, with names translated by `get_action_name()`. An action with the id `new-window` is left out, because Kompas's New Window runs it.

Each runs as in the dash, with `Shell.App.launch_action(id, global.get_current_time(), -1)`, and counts as a pick of the app. Kompas reads the actions from the `Shell.App`, which launches them, because the shell keeps an app's info when only its actions change. An action the app no longer names runs nothing and logs one warning.

**Finding one by typing.** A query of two or more words also finds an action when every word is in the app's name or the action's name, at least one is in the app's, and at least one word of two letters or more is in the action's alone. The tile shows the app's icon and the action's name, with the app's name as description. It ranks after every other match of an app or command, and each app gives at most 2. So "firefox private" finds New Private Window, and "private window" finds nothing new, because every browser has one. `new-window` is left out here too. The result id is `app-action:`, the app's id, `:` and the action's id. Its actions are Open and, when section 8.5 applies, Forget Picks. A pick is recorded like any other, and the apps source resolves the id, so it can stand among the recent picks (section 8.4).

Ground: `setApp` in `js/ui/appMenu.js`, `shell_app_launch_action` in `src/shell-app.c` and `app_is_stale` in `src/shell-app-system.c` (tag 51.2). `g_desktop_app_info_list_actions` and `g_desktop_app_info_launch_action` in `gio/gdesktopappinfo.c` (GLib 2.90.2). "Additional applications actions" in the Desktop Entry Specification, section 11. GLib's own search looks at no action names.

## 8. Ranking and pick history

### 8.1 Ranking

The list holds the parts of section 5.10. In the row part, an app ranks by sections 6.1 and 6.6, and a command by the name and keyword tiers of section 6.1. Within a tier, apps come before commands, which sort by folded name, then id (owner decision 2026-12-23). Each card keeps the order its source gave: windows as section 6.2 says, quick links and snippets by the name tiers, and a provider as it returned them. The cards Quick Links, Snippets, Scripts and Windows and each provider card list at most 5 results, and the row part as many as fit one line (section 5.12).

**Late results.** A card can arrive above the ones listed, and an unchanged row keeps its actor, so a click under way is not lost (section 6.4). Until you move the selection for the current query, the first result stays selected and the list shows the top. A selection key, a hover or opening a result's actions counts as moving it. Your row then stays selected while listed (else the first result, section 10.3), and the list scrolls only to show it (`QueryChoice` in `src/lib/selection.ts`; owner decision 2026-12-23, issue #242). Enter runs the row selected when the key is handled, even if a late result just landed on top. A card for older terms never reaches the list.

**The pick history only promotes.** Within the row part and within each card, results with a history score come first, highest first, and the rest keep their order. An entry applies when its stored prefix starts with the typed query, after folding both as in section 6.1. A result's score is the sum of the scores (section 8.3) of every entry for it that applies. The row part is promoted before its cut, so a picked result can rise from beyond it. A card is promoted after its source cut it (section 5.10). A provider card is promoted after each arrival. The history never changes the order of the cards. Activating a result records a pick under the query that listed it.

**No results.** When a query lists no result, near matches included (section 6.7), a dimmed "No results" label shows below the entry once no provider is still running. The rule is `showsNoResults` in `src/lib/search-status.ts`: the query does not fold to nothing (section 5.7), no result is listed (the web search row is not one), and every provider asked has answered or failed. A provider is running from the new query until it settles, the 150 ms delay of section 6.3 included. A failed call, a provider that is not running and a timeout all count as failed. With no provider enabled, or a provider search that throws, the query settles when the delay ends. So the label does not flicker while you type. Neither the empty query nor the action list shows a label.

The label is an `St.Label` between the entry and the result list, outside the list, so Up, Down and Enter never reach it. It is centred and dimmed like a row's description (section 5.2). A screen reader reads its text, because an `StLabel`'s accessible has the role `ATK_ROLE_LABEL` and takes the text as its name.

Ground: `js/ui/search.js` and `_search-results.scss` show "No results" once no provider is searching (tag 51.2). `src/st/st-label.c`. <https://developer.gnome.org/hig/patterns/feedback/placeholders.html>. Leaving out the HIG's placeholder icon and "Searching" is Kompas's own, so the popup stays compact.

### 8.2 Pick history file

History is one JSON file, `kompas/history.json`, in `GLib.get_user_data_dir()`, which is `$XDG_DATA_HOME` or `~/.local/share`. The shell gives an extension no data folder of its own, so Kompas builds the path. The file is `{"version": 1, "entries": [...]}`. Each entry has exactly `prefix` (the query, folded and trimmed as in section 6.1), `id`, `count` (an integer of at least 1) and `lastPick` (milliseconds since the Unix epoch). Two entries with the same prefix and id are added up. The file holds at most 500 entries; beyond that, the lowest scores (section 8.3) are dropped. Kompas stores no other typed text, and does not record the actions section 7.1 leaves out, nor Enter on a blocked command (section 10.1).

**Reading and writing.** `enable()` reads the file asynchronously, and a pick made before the read ends is added to the loaded entries. Kompas writes after each pick with `replace_contents_bytes_async`, which replaces a local file atomically and holds its bytes until done, unlike `replace_contents_async`. A new file is readable by you only (`G_FILE_CREATE_PRIVATE`). One write runs at a time. `disable()` cancels the read and any pending write, which leaves the old file in place.

**Failures.**

- A missing file: an empty history, and the file is created on the first pick.
- A file that cannot be read: an empty history in memory, one warning with the GLib error domain and code, and Kompas never writes over the file.
- A file that parses badly, has an unknown version or an entry of the wrong shape: Kompas moves it once to `history.json.corrupt`, starts empty and logs one error without the contents (section 4.6). The move deletes an older `history.json.corrupt` first, because `Gio.File.set_display_name_async` refuses an existing target. When the move fails, Kompas runs read-only.
- A failed write: one warning with domain and code, the picks stay in memory and the next pick tries again.

No log line names the file's path, a prefix or the contents.

Ground: <https://specifications.freedesktop.org/basedir/0.8/>; `GLib.get_user_data_dir()` in `js/misc/fileUtils.js` and `ExtensionBase` in `js/extensions/sharedInternals.js`, which offers no data folder (tag 51.2). `g_file_replace`, `g_file_replace_contents_async` and `g_file_replace_contents_bytes_async` in `gio/gfile.c`, `G_FILE_CREATE_PRIVATE` in `gio/gioenums.h` and `g_local_file_set_display_name` in `gio/glocalfile.c` (GLib 2.90.2).

### 8.3 Decay

Older picks count for less, so an old habit fades out over a few weeks. An entry's score is `count × 0.5^(age / 14 days)`, where the age is the time since its last pick: a pick from 4 weeks ago weighs a quarter.

### 8.4 Recent picks

The empty state `recent` (section 5.7) reads the five most recent picks from the history file, merged by result id, so a result picked under several prefixes shows once. It shows apps, commands, quick links, snippets and windows that are still open. A command resolves while its module lists it, so one whose service has gone is dropped like a closed window. A provider result is left out: its id is only valid for `GetResultMetas` when a result set returned it (`org.gnome.ShellSearchProvider2.xml`), and storing its name would put more user data on disk. Provider picks still count in ranking. Kompas walks the picks newest first, skips provider ids, resolves each through the sources and drops the ones that no longer resolve, until it has five (`src/lib/empty-state.ts`).

A pick from the empty state is recorded under the empty prefix. That entry moves the result up the recent picks and never applies to a typed query (section 8.1).

### 8.5 Forgetting a pick

A result that the history moved up for the query you typed has the action Forget Picks, last in its list, also after Search in (issue #313). The engine adds it, because a source knows neither the history nor the query. It is there when a history entry for that result applies (section 8.1). In the empty state every pick applies, so there it takes a result out of the recent ones.

The popup runs the action itself and stays open. It removes every entry with that result's id, under every text, but not its alias or hotkey, and shows the list again with the same query and selection. The file is written at once (section 8.2), and a pick made before the file was read is dropped too. A `disable()` during the write leaves the old file, and a file that could not be read is never written. There is no Undo, because picking the result again teaches Kompas the same.

## 9. Settings

### 9.1 Keys

The schema `org.gnome.shell.extensions.kompas` has the path `/org/gnome/shell/extensions/kompas/` and lives in `schemas/org.gnome.shell.extensions.kompas.gschema.xml`:

| Key | Type | Default | Values |
| --- | --- | --- | --- |
| `kompas-toggle` | `as` | `['<Super>k']` | one accelerator |
| `empty-state` | enum | `'recent'` | `recent`, `nothing`, `favourites` (section 5.7) |
| `popup-width` | `u` | `48` | 30 to 80, in em |
| `list-rows` | `u` | `8` | 4 to 20 |
| `web-search-url` | `s` | `'https://duckduckgo.com/?q=%s'` | an `http` or `https` address with `%s` (section 10.3) |
| `quick-links` | `a(sss)` | Wikipedia, GitHub and OpenStreetMap | name, keyword and address (section 10.7) |
| `snippets` | `a(sss)` | empty | id, name and text (section 10.9) |
| `clipboard-history` | `b` | `false` | keep a clipboard history (section 10.11) |
| `clipboard-skip-apps` | `as` | `[]` | desktop ids whose copies the history skips (section 10.11) |
| `scripts` | `a(ss)` | empty | file name and SHA-256 of each approved script (section 10.14) |
| `aliases` | `a(sss)` | empty | alias, result id and name (section 10.10) |
| `hotkeys` | `a(sss)` | empty | slot key, result id and name (section 10.10) |
| `kompas-hotkey-1` to `kompas-hotkey-10` | `as` | `[]` | one accelerator each (section 10.10) |
| `welcome-shown` | `b` | `false` | the notification of the first run was shown (section 4.8) |
| `prefs-request` | `(sssx)` | three empty texts and 0 | a request to the preferences window (section 10.10) |

`popup-width` and `list-rows` have a schema `<range>`, so GSettings refuses a value outside it. The popup reads them each time it opens and sets them as inline styles: the box's `width`, and the list's `max-height` as `list-rows` units (`popupSize` in `src/lib/size.ts`). Both are in em, so they grow with Large Text (section 5.2). The width moves in steps of 5em in the preferences window, while the schema takes any value in range. The owner chose these two settings and their ranges (issue #157, owner decision 2026-12-20) and the default width of the cards (section 5.10). No setting cuts the results: the width decides the row of icons (section 5.12), and each card shows at most 5, as a provider does in the overview.

`empty-state` is a schema `<enum>` (`org.gnome.shell.extensions.kompas.EmptyState`), so GSettings rejects any other value. The code still narrows the string it reads and falls back to `recent`. Mutter requires a keybinding key to be a string array, and a key missing from the schema aborts the shell. So the schema and the code use one constant for each name, in `src/lib/settings.ts` and `src/lib/empty-state.ts`, shared by the extension and the preferences window. The settings are read with `Extension.getSettings()`, which loads the schema from the extension's `schemas/` folder.

A value stored for a key that has left the schema, such as an earlier `popup-scale`, stays in the backend and does nothing, without a warning from GSettings.

Ground: `js/extensions/sharedInternals.js` (tag 51.2); `src/core/keybindings.c` (Mutter 51.2) requires the string array; `gio/gsettings.c` and `gio/gkeyfilesettingsbackend.c` (GLib 2.90.2). <https://gjs.guide/extensions/review-guidelines/review-guidelines.html>, <https://gjs.guide/extensions/development/preferences.html> and <https://docs.gtk.org/gio/class.Settings.html>.

### 9.2 Preferences window

`prefs.js` (`src/prefs.ts`) fills the `Adw.PreferencesWindow` of GNOME Shell's preferences host, which calls `fillPreferencesWindow(window)` on the extension's `ExtensionPreferences` subclass. One page has groups for the shortcut, results, web search address, quick links, snippets, scripts, clipboard history (section 10.11), aliases with hotkeys, and the keyboard (section 9.3). The results group has the empty state as an `Adw.ComboRow`, and the width and height as `Adw.SpinRow`s bound with `Gio.Settings.bind()`. The combo row writes the enum nick and follows `changed::empty-state`. The search address is an `Adw.EntryRow` with an apply button. An address that section 10.3 refuses is not saved: the row gets the `error` style and the group's description says why. The shortcut row's subtitle names a clash.

Preferences run in a separate process without the shell's code and must not import Clutter, Meta, St or Shell, so the conflict check reads GSettings and D-Bus only. `src/dbus.ts` is the one D-Bus call helper, shared with the shell (section 6.3). It connects no signals, because the preferences process has no `connectObject` (section 4.3).

**Capturing a shortcut.** libadwaita has no capture widget, so the shortcut row opens an `Adw.Dialog` that reads each press as gnome-control-center's editor does. `decideCapture` in `src/lib/capture.ts` decides: a bare Escape cancels, a bare BackSpace removes the shortcut, and Caps Lock is dropped. A letter, digit or space with no modifier or Shift alone is refused, because it could no longer be typed anywhere, and so are the keys GNOME refuses, such as Home, Return and the arrows. While the dialog shows, the window inhibits system shortcuts, so a keystroke GNOME Shell would act on reaches it.

**The conflict check** compares the chosen key with three read-only sets:

1. **GNOME:** the keys of `org.gnome.desktop.wm.keybindings`, `org.gnome.mutter.keybindings`, `org.gnome.mutter.wayland.keybindings`, `org.gnome.shell.keybindings` and `org.gnome.settings-daemon.plugins.media-keys`, plus the custom shortcuts at the paths in `custom-keybindings` (relocatable schema `org.gnome.settings-daemon.plugins.media-keys.custom-keybinding`, key `binding`). A schema is opened only when the default source finds it, because settings-daemon may be missing.
2. **Other extensions:** each active extension other than Kompas, from `ListExtensions()` on `org.gnome.Shell.Extensions`. The window reads the `as` and `s` keys of the entry's `settings-schema`, as the shell does (section 5.4). This is a heuristic, because a key that holds an accelerator is not always a keybinding.
3. **Apps' portal shortcuts:** those you approved for an app through the `org.freedesktop.portal.GlobalShortcuts` portal. gnome-control-center stores them in the schema `org.gnome.settings-daemon.global-shortcuts` and a relocatable schema per app (`src/lib/portal.ts`). These are the approved shortcuts, not the live grabs, because the portal lists them to the owning app only. The schemas are undocumented, so a later GNOME may move them.

Both sides are normalised in one plain module, which the shell's log check (section 5.4) shares: modifier aliases merge (`<Super>` and `<Mod4>`; `<Primary>`, `<Control>` and `<Ctrl>`), modifiers compare as a set, and a single letter compares in lowercase. On a clash the shortcut row shows `Also used by:` and the binding's schema summary, the name you gave a custom shortcut, the extension's name or the app id of a portal shortcut, whose description stays out. A key without a summary shows its schema id and key.

The window runs the check when it opens and on each `changed::kompas-toggle`; a newer check discards an older result. `findClashLabels` in `src/lib/shortcut-check.ts` reads the three sets. A set that fails, such as a `ListExtensions()` call not answered within 5 seconds, is logged as `<set> failed` and counts as empty, so the other two still show.

Ground: <https://gjs.guide/extensions/development/preferences.html>, and <https://gjs.guide/extensions/review-guidelines/review-guidelines.html> for the import rule. `org.gnome.Shell.Extensions.xml`, `js/ui/extensionSystem.js`, `js/ui/inhibitShortcutsDialog.js`, `js/misc/extensionUtils.js` and the preferences host (`js/extensionPrefsDialog.js`, `js/extensionsService.js`) (tag 51.2). `data/org.gnome.settings-daemon.global-shortcuts.gschema.xml.in` (gnome-settings-daemon 51.1). `panels/keyboard/` of gnome-control-center 51.2.1 for the capture and the portal approvals. `gtk/gtkaccelgroup.c` (GTK 4.24.2), <https://docs.gtk.org/gdk4/method.Toplevel.inhibit_system_shortcuts.html>, `src/globalshortcuts.c` (xdg-desktop-portal-gnome 51.0), `gio/gsettings.c` (GLib 2.90.2) and `src/adw-entry-row.c` (libadwaita 1.10.0).

### 9.3 The popup's keys in the window

The Keyboard group, the last on the page, has one row, Keyboard Shortcuts, which opens an `Adw.ShortcutsDialog` with the popup's keys, as Ctrl+? does (section 5.6). The keys include Page Up and Page Down, Ctrl+, and Ctrl+?. One dialog shows at a time. The HIG gives an app that dialog and shortcut (<https://developer.gnome.org/hig/reference/keyboard.html>), and libadwaita has it from 1.8 (`src/adw-shortcuts-dialog.c`). The list follows `src/keys.ts` and the popup's Backspace in the clipboard view and in a script's view. `src/prefs-keyboard.ts` takes gettext as an argument, so the harness can build the dialog in a Gtk client of its own.

### 9.4 What the preferences tell a screen reader

A form's error, a refused shortcut and the web search's "Not saved" are announced (`gtk_accessible_announce()`), a form's error only when its text changes. The field that holds what can't be saved is marked invalid, with an error message relation in a dialog. A remove button is named after its row, such as "Remove Approval of backup.sh" (<https://docs.gtk.org/gtk4/iface.Accessible.html>).

## 10. Commands

A command is a result that changes a setting of the session, opens Kompas's preferences (section 10.2) or GNOME's screenshot view (section 10.18), works with the clipboard history (section 10.12), or locks, suspends or ends the session (section 10.8). `CommandSource` (`src/sources/commands.ts`) is one source for the engine (section 6.4) that holds command modules, each in its own file (`src/commands/`) behind one interface: a fixed id, its name and keywords, its icon, its state now, the signals it follows while the popup is open, running an action, and the texts of its OSD, or none. Commands have their own actions (section 7.1) and the ids `command:<id>`. The decisions in this section are the owner's (2026-12-20, issue #19), from a design round with mockups and a check of each route against its source.

### 10.1 Command rows

A command stands among the apps as a tile: an icon and the command's name with the match in bold (section 5.2). Its description is for a screen reader and the preview pane (section 5.12). Commands rank among the apps in the row part, by match and pick history (section 8.1). They get no card and no prefix of their own: search stays global, and no typed prefix limits a search to one source (owner decision 2026-12-19 on #19; <https://developer.gnome.org/hig/patterns/nav/search.html>). A recent command shows in the empty state `recent`.

**Badge.** A command that switches shows "On" or "Off" under its name, and its description names what Enter does, "Turn on" or "Turn off". "On" is filled with the accent colour and "Off" is a neutral surface, both from the shell's `.button.default` and `.button`, so no fixed colour is used and the state shows in more than the word. A command with no state has no badge.

A module reports `on`, `off`, `blocked` or none, or null when not to be listed. One that throws is logged by id and left out (section 4.7). A switch would suggest that you click the switch, while Enter acts on the whole row. The row follows the state while the popup is open (section 6.4).

**Actions.** A command that switches offers `turn-on` or `turn-off`, never "toggle", so a state that changes while the action list is open cannot turn your choice around. A command without a state offers `open`, with the description "Open"; a power command has its own (section 10.8). Enter or a click runs the command and closes the popup; only Clipboard History keeps it open (section 10.12). A pick is recorded like any result, except on a blocked command.

**The OSD.** A command whose effect you cannot see (caffeine, Wi-Fi, Bluetooth, airplane mode) shows the shell's OSD with its icon and new state on the popup's monitor, as the paste fallback does (section 7.2). It waits until the state has switched, at most 2 seconds: "Caffeine on" or "Caffeine off". When the call fails or the state does not follow, it says that it did not work, such as "Could not turn on Wi-Fi", and the log gets the D-Bus error name only (section 4.7). A failed call shows that message when the 2 seconds are over. Each text is one translatable sentence, because Dutch puts the words in another order. `SwitchReports` in `src/lib/switch-report.ts` does the wait, polling `state()`, because the popup and the module's signals are gone by then. A newer switch of the same command replaces the wait, and `disable()` ends each without an OSD.

**Blocked.** A command whose service or hardware is missing is not listed (section 10.2). The shell greys out or hides its toggle when a hardware switch blocks it. Kompas lists such a command with the state `blocked`, which goes before on and off, the badge "Blocked" and one action, `show-block`, whose label is also the description, such as "Turned off by a hardware switch". Enter closes the popup and shows an OSD that names the switch, "Wi-Fi is turned off by a hardware switch". It writes nothing and is not recorded. The module supplies both texts, because a switch can also force a state on. A switch that turns blocked during the 2 seconds ends in the failure text.

**Matching.** The name and keywords are translated. The keywords are one string separated by semicolons, as in a desktop file, and the English name and keywords match too, so a command found in a manual works in every language. The English name ranks by the name tiers of section 6.1 and the keywords by the keyword tier (`rankCommands` in `src/lib/commands.ts`). A match on the English name bolds nothing while the translated one shows (section 5.2). A tier sorts by folded name, then id.

Ground: the HIG search pattern; `.button` and `.button.default` in `gnome-shell-dark.css`, `gnome-shell-light.css` and `gnome-shell-high-contrast.css`, `-st-accent-color` and `-st-accent-fg-color` in `st-theme-node.c`, and `showOne` of `OsdWindowManager` in `js/ui/osdWindow.js` (tag 51.2), which hides the level bar without a level. `Keywords` in the Desktop Entry Specification, section 6.

### 10.2 Routes

Each command changes the state that the shell's own quick settings toggle changes, through D-Bus or GSettings, never through the toggle's actor or private members.

- **Dark style** writes `color-scheme` of `org.gnome.desktop.interface`: `prefer-dark` on, `default` off, as the toggle does; `prefer-light` counts as off. The toggle's screen fade is internal, so Kompas leaves it out. The shell turns light only for `prefer-light`, so its panel and Kompas stay dark on `default` (owner decision 2026-12-23, #244). A refused write is logged as `dark style: color-scheme was not written`.
- **Caffeine** keeps the session from going idle, so the screen neither dims nor blanks: `Inhibit(app_id, 0, reason, 8)` on `org.gnome.SessionManager`, where 8 is the idle flag, and `Uninhibit(cookie)` to end it. The app id is the UUID. The reason must not be empty, and a person can read it (`gnome-session-inhibit --list`), so it is translated. The shell's interface XML holds no `Inhibit`, so Kompas makes both calls itself, with `NO_AUTO_START`. The state is whether Kompas holds a cookie; `IsInhibited(8)` is not used, because it is true for any app's inhibitor. It is listed while the session manager has an owner (section 10.5).
- **Wi-Fi** sets `WirelessEnabled` on `org.freedesktop.NetworkManager` on the system bus. It is on when that is true, blocked when `WirelessHardwareEnabled` is false, and listed when `NetworkingEnabled` is true and `RadioFlags` has bit `0x1`, a Wi-Fi device or rfkill switch. A missing or mistyped property unlists it. NetworkManager authorizes the write with `org.freedesktop.NetworkManager.enable-disable-wifi`, which allows an active local session without a password.
- **Bluetooth** on: sets `BluetoothAirplaneMode` on `org.gnome.SettingsDaemon.Rfkill` to false, then `Powered` true on the default adapter's `org.bluez.Adapter1` when it is still off. Off: sets `BluetoothAirplaneMode` to true and writes nothing else. Both follow `toggleActive` in `js/ui/status/bluetooth.js`. The default adapter is the highest numbered one (README of gnome-bluetooth 47.2); Kompas compares numbers, so `hci10` beats `hci9`. It is on when that adapter is `Powered`, and off otherwise, also without an adapter, because one can appear once the block lifts. It is listed when `BluetoothHasAirplaneMode` is true and BlueZ has listed its objects, and blocked when `BluetoothHardwareAirplaneMode` is. A missing or mistyped property unlists it.
- **Airplane mode** sets `AirplaneMode` on the same Rfkill service, as `js/ui/status/rfkill.js` does. It is listed when `HasAirplaneMode` and `ShouldShowAirplaneMode` are true, and blocked when `HardwareAirplaneMode` is: a hardware switch then forces it on, and the texts say "Turned on by a hardware switch". While it is on, Bluetooth is off. Turning Bluetooth on lifts only the Bluetooth block, and gnome-settings-daemon reports airplane mode on only while every rfkill switch is blocked, so it then reads off.
- **Kompas Preferences** opens a window, so it has no badge or OSD, and its description reads "Open" (owner decision 2026-12-23). Enter closes the popup and calls `OpenExtensionPrefs` on `org.gnome.Shell.Extensions` itself, with the arguments `openPreferences()` uses, because that method returns nothing and a call can get lost: the service quits about 2 s after its last window closes, and a call that reaches it then fails with `NoReply` or `UnknownMethod`. Kompas waits at most 2 s until the name has no owner and calls once more, which starts a new service (issue #315). It logs any other failure, and a second one, by D-Bus error name (section 4.6). `disable()` cancels the wait. An open Kompas window is brought to the front (section 10.10). When another extension's window is open, the shell refuses a second one.

The shell uses libnm and GnomeBluetooth. Kompas calls the services directly: a second `NM.Client` would mirror every NetworkManager object inside the shell, gnome-bluetooth's README says its library has nothing for application developers, and a missing typelib would keep the extension from loading.

Ground: `js/ui/status/`, `js/ui/main.js`, `js/ui/sessionMode.js`, `js/ui/extensionSystem.js`, `js/dbusServices/dbusService.js` and `data/dbus-interfaces/org.gnome.SettingsDaemon.Rfkill.xml` (GNOME Shell 51.2). `plugins/rfkill/gsd-rfkill-manager.c` (gnome-settings-daemon 51.1), `org.gnome.SessionManager.xml` (gnome-session 51.0), `introspection/org.freedesktop.NetworkManager.xml` and `nm-dbus-interface.h` (NetworkManager 1.58.1), and BlueZ's `bluetooth.conf`, which lets every user call `org.bluez`.

### 10.3 Web search

Every query that does not fold to nothing (section 5.7) ends with one more row, in a card headed Web below the others (section 5.10): "Search the Web for" and the query in quotation marks. It is one translated sentence as the row's name, with no description, so a long query is cut off at its end. Line breaks in pasted text show as spaces. Enter opens the search in the default browser. The row comes from `src/sources/web-search.ts`, has the fixed id `web-search`, so no query reaches a log, and is never promoted. Its one action, `search-web`, is labelled Open and is not recorded (section 7.1).

**Never by accident.** Kompas never selects this row for you (owner decision 2026-12-23): when nothing else matches, no row is selected, Enter does nothing, and Down selects the web row. So a typo and Enter send nothing to a search engine. The row does not count as a result for "No results" (section 8.1). A late provider result is selected when no row is, or when you have not moved the selection; a web row you chose stays selected. `keepSelection` and `QueryChoice` in `src/lib/selection.ts` hold these rules.

**The address.** GNOME has no setting for a search engine outside its own browser, so Kompas has `web-search-url` (section 9.2). A value is used when it holds `%s` exactly once and parses as an `http` or `https` address with the query filled in (`src/lib/web-search.ts`). Else Kompas logs that the setting is invalid, without its value, and uses the default. The trimmed query is encoded with `GLib.Uri.escape_string`, which escapes all but unreserved characters.

**Opening it.** After the popup closed, Kompas calls `Gio.AppInfo.launch_default_for_uri_async` with a context from `global.create_app_launch_context(global.get_current_time(), -1)`. A failure is logged by error domain and code, because the message can hold the address. `disable()` cancels a launch that still runs.

Ground: <https://docs.gtk.org/gio/type_func.AppInfo.launch_default_for_uri_async.html>, <https://docs.gtk.org/glib/type_func.Uri.escape_string.html>, <https://docs.gtk.org/glib/type_func.Uri.parse.html>, `create_app_launch_context` in `js/ui/status/network.js` (tag 51.2). `default-search-engine` is a key of `org.gnome.epiphany` only (epiphany 51.3).

### 10.4 Not in v0.4.0

Commands for a drop-down terminal (ddterm) and for sending to a phone (GSConnect) are not built: each works only with that extension installed. A command for either is listed only while its extension is active. Issue #218 holds the routes and the open questions.

### 10.5 Services and their lifetime

Kompas starts no service, except the one that passes on Lock (section 10.8). Caffeine reads no property, so it watches the name `org.gnome.SessionManager` with `Gio.bus_watch_name` without `AUTO_START`, and `destroy()` removes the watch. Wi-Fi and the two Rfkill commands follow a service's properties with `ServiceProxy` (`src/service-proxy.ts`): one `Gio.DBusProxy`, created asynchronously when Kompas is enabled, with `DO_NOT_AUTO_START` and `DO_NOT_CONNECT_SIGNALS`, because it reads properties only. A command is not listed until the proxy or the first report of a watch arrives. A service counts as there while its name has an owner.

When the proxy arrives, the service starts or stops, or a property changes, the module calls `changed()` if the popup is open, and the command enters or leaves the list with the selection kept. The helper keeps its signals connected for the module's lifetime, on its own tracker (section 4.3), and the cache serves the OSD wait after the popup closed. A write goes through `org.freedesktop.DBus.Properties.Set` with `NO_AUTO_START`, and a refused one is logged by D-Bus error name. `destroy()` cancels the creation and pending writes and drops the proxy. Each enable builds new modules.

**The shared Rfkill proxy.** Bluetooth and airplane mode read one `Rfkill` (`src/rfkill.ts`), which wraps one `ServiceProxy` and tells each command of a change. `extension.ts` owns it and registers its undo before the commands', so it goes after them.

**BlueZ adapters.** `BluezAdapters` (`src/bluez-adapters.ts`) watches `org.bluez` without `AUTO_START`, follows the adapters' signals and lists them with `GetManagedObjects`, which activates nothing. It keeps each adapter's path and `Powered`, and no name or address. `Gio.DBusObjectManagerClient` is not used: it has no call that ends its subscriptions, and it keeps a proxy for every device.

**A late adapter.** An rfkill block can take an adapter off the bus. The shell writes `Powered` only on the adapter it has at the click and leaves a later one to BlueZ's `AutoEnable`. Kompas also writes `Powered` on a default adapter that appears or changes within the 2 seconds of section 10.1, so the switch works with `AutoEnable` off. It writes each adapter once, only after the unblock was answered, and a turn off drops the pending turn on at once (`PowerSwitch` in `src/lib/bluetooth.ts`). A `Powered` write that arrives while the block still holds is refused and logged, and BlueZ powers the adapter when the block lifts.

**The caffeine cookie.** gnome-session drops an inhibitor when its caller's bus name goes, but Kompas calls on the shell's connection, which outlives `disable()`. So `destroy()` sends `Uninhibit` without waiting, because the shell refuses a `disable()` that returns a promise. An `Inhibit` call is never cancelled and has no timeout: either drops the cookie while the inhibitor stays. A cookie that arrives after `destroy()` is given back at once, and the last wish wins (`src/lib/inhibitor.ts`). A failed `Uninhibit` leaves caffeine on, and Turn off and `destroy()` send the cookie again. When the session manager leaves the bus, Kompas drops the cookie without a call.

**The lock screen.** GNOME disables Kompas while the screen is locked (section 4.9), so caffeine ends when you lock the screen and stays off after you unlock it (owner decision 2026-12-23). It also ends when the shell disables an extension enabled before Kompas, because the shell then disables and enables every later one again.

**Tests.** The harness sets `DBUS_SYSTEM_BUS_ADDRESS` to its throwaway bus, for the shell and for the services that bus activates, so no check reaches the host's NetworkManager or BlueZ. The test extension first compares the ids of the two buses and runs no other check when they differ. Fakes of the services run on that bus. An invented app handles `https`, so no check starts a browser.

Ground: `js/ui/extensionSystem.js` and `js/ui/sessionMode.js` (tag 51.2), `gnome-session/gsm-manager.c` and `gsm-inhibitor.c` (gnome-session 51.0), `gio/gdbusconnection.c`, `gio/gdbusaddress.c`, `gio/gdbusproxy.c` and `gio/gdbusobjectmanagerclient.c` (GLib 2.90.2), <https://docs.gtk.org/gio/func.bus_watch_name.html>, <https://docs.gtk.org/gio/class.DBusProxy.html>, <https://docs.gtk.org/gio/class.DBusObjectManagerClient.html>, and `plugins/policy.c` and `src/rfkill.c` (BlueZ 5.88).

### 10.6 Answers

A calculation, or a unit or currency conversion, shows its answer as the first row, selected, so Enter pastes it (owner decision 2026-12-23). GNOME Calculator's search provider computes it, so Kompas has no calculator and connects to nothing. A currency answer uses the rates Calculator last stored; the provider never downloads them, so without them there is no answer until you open Calculator.

**The row** has the answer in large bold and, below it, what you typed, with Calculator's icon. The kind is `answer`. Its default action is Paste back (section 7.2), and the list also has Copy, and Open in Calculator with the label Calculator gives it. The actions are the row's own (`paste-answer`, `copy-answer`, `open-calculator`), and none is recorded, so no calculation reaches the history file. Kompas pastes the text as Calculator writes it, with a real minus sign (U+2212) and "×10⁻²³" for a power of ten.

**When it shows.** Calculator also answers names, because it knows constants and multiplies without a sign: "g" gives 9.80665 and "k-9" gives −9. Such a row must not push an app off the top. So `asksForAnswer` in `src/lib/answer.ts` takes only these shapes:

- An operator (`+ - − * × / ÷ ^`) with a digit, closing bracket, `%`, `!` or superscript on its left. A hyphen between a digit and a word is part of a name, as in "7-zip".
- A digit followed by `!`, a `√`, or a name of two or more letters followed by an opening bracket, such as "sqrt(2)".
- A percentage of a number, such as "15% of 80".
- The whole text is a number, a unit, a word of two or more letters and another unit. Any word will do, because Calculator translates "in" and "to" and refuses words it does not know.

Text with a date in digits, a number group that starts with 0 and has a hyphen (a phone number), text that starts with `!` (section 10.7) and text of more than 256 characters are none of these. Any other query leaves Calculator's result in its card (section 6.3).

**The source.** `AnswerSource` (`src/sources/answer.ts`) takes the provider with the bus name `org.gnome.Calculator.SearchProvider` from the list of section 6.3, so nothing shows when Calculator is missing or turned off in Settings. For these shapes it calls the provider at once, without the 150 ms delay, because one local call replaces a wait you would notice, and the provider source leaves Calculator out. Each keystroke drops the old answer, so Enter never pastes the answer to an earlier text. An answer is the result with a non-empty `clipboardText`; the one whose id starts with `open-in-calculator-` gives the last action.

**Percentages.** Calculator does not answer "15% of 80", so Kompas sends "15%*80". The word "of" is translated, and the English one always works. Everything else goes to Calculator as typed, with its rules for the decimal sign.

Ground: `terms_to_equation`, `solve_equation`, `get_result_metas` and `activate_result` in `search-provider/search-provider.vala`, `lib/equation-lexer.vala` and `lib/currency-provider.vala` (gnome-calculator 51.1).

### 10.7 Quick links

A quick link has a name, an address and an optional keyword. The preferences window holds them in one list, for a search on a website and for a page you open often (owner decision 2026-12-23). `QuickLinkSource` (`src/sources/quick-links.ts`) comes after the commands, and its results have the kind `link`.

**With the prefix.** `!`, a keyword, a space and text, such as "!w lighthouse", show "Search Wikipedia for “lighthouse”" first in the Quick Links card (section 5.10). It works for a link whose address has `%s`. Its id is `link-search`, and its action `search-link` is not recorded. The other sources find nothing for such a query as a rule, so Kompas selects it.

`!` alone, or with the start of a keyword and no text after it, lists all links whose keyword starts with it, sorted by keyword. A link without a keyword is not among them. A keyword that no link has shows nothing of its own, so the web search row sends the text on as typed. Case and accents do not matter. The prefix adds rows and filters nothing: every other source still searches the whole text.

**By name.** A link matches on its name by the tiers of section 6.1 and stands in the Quick Links card, which lists at most 5. The description is the keyword with its `!`, when it has one. Enter opens the address, with nothing in place of `%s`.

**History.** Open is recorded, so the link shows in the recent list. The id is `link:` and the first 16 hexadecimal digits of the address's SHA-256. So a renamed link keeps its history, one with a new address starts again, and neither name nor address reaches the history file or a log.

**The setting.** `quick-links` is `a(sss)`: `(name, keyword, address)`. Its default holds Wikipedia (`w`), GitHub (`gh`) and OpenStreetMap (`osm`). The rules, in `src/lib/quick-links.ts`:

- A name is not empty.
- A keyword is empty, or one word without a space or `!` that no other link has, compared without case and accents.
- An address holds `%s` at most once, and no two links share one. With `%s` it is an `http` or `https` address, both with a word filled in and with nothing. Without it, any address that parses with a scheme is accepted, so an app's own links work.

The preferences window has a group for the links, with a row for each and a dialog to add, change or remove one, and it refuses a link that breaks a rule. It still lists a broken one from another tool, so you can repair it. The shell skips it, keeps the first of two that share a keyword or an address, and logs how many it skipped.

Ground: `launch_default_for_uri_async` and `escape_string` as in section 10.3; <https://docs.gtk.org/glib/func.compute_checksum_for_string.html>.

### 10.8 Power commands

Lock Screen, Suspend, Log Out, Restart and Power Off are commands without a state or badge (section 10.1). They have the names, icons and keywords of the shell's own search, copied into Kompas's translations. Suspend also gets the keyword "sleep" and a moon as its icon, because the shell's pause icon says little beside a name.

| Command | Call | Listed when | Description |
| --- | --- | --- | --- |
| Lock Screen | `Lock` on `org.gnome.ScreenSaver` | `disable-lock-screen` is false and `org.gnome.Shell.ScreenShield` has an owner | Locks right away |
| Suspend | `Suspend` | `CanSuspend` is not 0 | Suspends without asking |
| Log Out | `Logout(0)` | `disable-log-out` is false | Asks first |
| Restart | `Reboot` | `CanReboot` is not 0 | Asks first |
| Power Off | `Shutdown` | `CanShutdown` is not 0 | Asks first |

All but Lock are methods of `org.gnome.SessionManager`, and the two keys are in `org.gnome.desktop.lockdown`. GNOME shows its own dialog for the last three, so Kompas asks nothing itself (owner decision 2026-12-23). That dialog acts by itself when its countdown ends. With the key `logout-prompt` off, the description reads "Without asking". The shell hides Log Out for a single local user with one session; Kompas lists it always, because you typed its name.

Kompas does not use the internal `SystemActions` object (section 6.3). The shell has a screen shield, and owns that bus name, only where it can lock, which needs GDM.

**Availability.** The three `Can` calls run in `enable()`, for a hotkey (section 10.10), and each time the popup opens, because a polkit rule can change without a signal. Until a reply arrives a command keeps its last answer, and before the first it is not listed. A failed call unlists it.

**The calls** are asynchronous, because `org.gnome.ScreenSaver` calls back into the shell, and have no timeout, because they reply only after the dialog closes or the screen locked. A cancelled dialog and a call that `disable()` cancels are not logged. Any other refusal is logged by D-Bus error name and has no OSD. `Suspend` always reports success.

**History.** Their action is `run-power`, which is not recorded (section 7.1). So none is promoted, and none shows in the recent list, where opening Kompas and pressing Enter would run it.

**Tests.** The checks use an invented session manager and screen saver on the harness's own session bus. The screen saver has a service file that could start the real one, so the invented one owns its name before the first check. The session manager has none, and its name is owned during each power check. Before a check runs a power command, it verifies that the invented services own the names, so no check can end, lock or suspend a real session.

Ground: `js/misc/systemActions.js`, `js/misc/loginManager.js`, `js/ui/endSessionDialog.js`, `js/ui/shellDBus.js` and `js/dbusServices/screensaver/screenSaverService.js` (tag 51.2); `gnome-session/org.gnome.SessionManager.xml`, `gsm-manager.c` and `gsm-systemd.c` (gnome-session 51.0).

### 10.9 Snippets

A snippet is a saved piece of text with a name, which Kompas pastes into the window you were in (owner decision 2026-12-24, issue #268). `SnippetSource` (`src/sources/snippets.ts`) comes after the quick links, and its results have the kind `snippet`.

**Finding one.** A snippet matches on its name by the tiers of section 6.1 and stands in the Snippets card, which lists at most 5. It has no badge. Its description is the start of its text. `;` alone lists every snippet, and `;` with text those whose name matches, all of them, as `!` does for quick links. For a query that starts with `;`, the search providers and the file index are not asked, so no snippet name goes to another app. The web search row stays.

**Actions.** Enter pastes the text (section 7.2), and Copy only puts it on the clipboard. Both are recorded. A row shows the first line with content, at most 200 characters, and the preview pane the first 12 lines, at most 2,000 characters, because the shell lays out a label on its main thread.

**The setting.** `snippets` is `a(sss)`: `(id, name, text)`. The id is a random UUID (`GLib.uuid_string_random`, <https://docs.gtk.org/glib/func.uuid_string_random.html>), so a renamed or changed snippet keeps its history, alias and hotkey. The result id is `snippet:` and that UUID. The rules, in `src/lib/snippets.ts`:

- A name is not empty and has one line. Two snippets may share a name.
- A text is not empty and is at most 64 KiB in UTF-8. It is pasted exactly as written, line breaks included.
- An id is not empty, and no two snippets share one.

The preferences window has a group for the snippets, with a row for each and a dialog to add, change or remove one, with Undo, as for quick links (section 10.7). The dialog refuses a snippet that breaks a rule and says why. The shell skips a broken one from another tool and logs how many. Names and texts never reach a log. The history file (section 8.2) gets the id and what you typed to find it. The settings live in your dconf database in plain text, and the dialog says so: "Do not save passwords here." It also warns that a text ending in a line break can run a command when you paste it in a terminal.

Kompas cannot expand a code while you type in another app, because an extension has no supported way to read what you type there.

### 10.10 Aliases and hotkeys

An alias is your own short name for one result. A hotkey runs one result without opening the popup (owner decision 2026-12-24, issue #269). Both work for results whose id stays the same: apps, commands, quick links (`link-search` excepted), snippets and scripts.

**Setting one.** Their actions end with Set Alias… and Set Hotkey…, which are not recorded. Each opens Kompas's preferences with a dialog for that result, and Ctrl+? asks the same way for the list of keys (section 9.3). The popup cannot capture keys itself, because a shortcut GNOME uses fires instead of reaching it (section 9.2).

The call that opens the window (section 10.2) cannot carry a request, so Kompas first writes `(kind, id, name, time)` to `prefs-request`. The window handles and empties the key, and ignores a request older than 30 seconds, because the shell opens no window while one of another extension is open. Ctrl+, and the Kompas Preferences command empty the key first. An open Kompas window is activated with `Main.activateWindow` and no call, because the host refuses a second one and `present()` has no activation token.

A group in the preferences lists every alias and hotkey, with change, remove and Undo. Undo never takes back a newer choice: a result's new alias or hotkey stays, and so does an alias another result has by now. A hotkey whose keys are in use comes back without them. Quick links follow the same rule for their address and keyword.

**Resolving an id.** `Engine.resolve(id)` asks each source's `resolve` (section 6.4), also while the popup is closed. A source that reads its setting in `open()` then reads it in `resolve`, and the power commands ask what is possible in `enable()` too (section 10.8).

**Aliases.** `aliases` is `a(sss)`: `(alias, result id, name)`; the name is what the preferences show, also when the app is gone. When the whole folded query equals an alias, the engine resolves the id and removes the result from its normal place. An app or a command then leads the row part, which goes above every other part. A quick link, a snippet or a script goes in the first part, above an answer (section 5.10). Its badge is the alias, unless it has one of its own. The engine keeps that badged copy while the source returns the same object, so the row is not rebuilt (section 6.4). An id that resolves to nothing adds nothing. The rules, in `src/lib/aliases.ts`: an alias is 1 to 32 characters, starts with a letter, has no space at either end, and no two are equal after folding. A result has at most one.

**Hotkeys.** Mutter takes the GSettings key's name as the binding's name and refuses a second one, so a relocatable schema cannot give each result its own. The schema has ten slots, `kompas-hotkey-1` to `kompas-hotkey-10`, and `hotkeys` says which result each holds. The entry is written before the slot, and removing a hotkey empties the slot first. `enable()` registers all ten as section 5.4 does for the toggle. With all ten in use, the dialog says so and saves nothing. It captures keys as section 9.2 does (`src/prefs-capture.ts`). A slot with keys and no entry counts as free.

The modes are `NORMAL` and `OVERVIEW`, so a hotkey does nothing while the popup is open or the screen is locked. It runs the result's default action and is not recorded, because the history keys a pick by its query. An id that resolves to nothing shows the OSD "This shortcut's result is no longer available". Suspend and Lock Screen act at once, and Log Out, Restart and Power Off show GNOME's dialog (section 10.8).

**A hotkey that pastes.** Kompas begins the paste session, hides the overview and sets the clipboard. The hotkey's keys are still down, and a held Super would join the Ctrl+V. So Kompas waits until the seat state shows no Ctrl, Shift, Alt or Super, at most 1 second, and then runs section 7.2 from step 4. It also waits for the overview to close, whose grab keeps the keys from the window. Right before each key press, `Main.actionMode` must be `NORMAL`; releases are always sent. When the wait runs out or the mode differs, it ends the session and shows the fallback message. Opening the popup, another hotkey and `disable()` cancel the wait.

**Clashes.** The conflict check of section 9.2 runs in the hotkey dialog, which shows a clash and saves only when you press Save. This dialog and the toggle's refuse a combination that the toggle or another slot holds. The log check of section 5.4 covers the slots too.

Ground: `js/ui/windowManager.js`, `js/extensions/extension.js`, `js/dbusServices/extensions/extensionsService.js`, `js/ui/overview.js` and `src/shell-global.c` (GNOME Shell 51.2); `src/core/prefs.c`, `src/core/keybindings.c`, `src/core/events.c` and `src/backends/native/meta-seat-impl.c` (Mutter 51.2).

### 10.11 Clipboard history

GNOME keeps no clipboard history. With `clipboard-history` on, Kompas keeps the last 50 texts and images you copied, in memory only (owner decisions 2026-12-23 and 2026-12-24, issue #224). It is off by default, and while off Kompas connects nothing and keeps nothing.

**What is kept.** `ClipboardWatcher` (`src/clipboard-watcher.ts`) follows `owner-changed` of `global.display.get_selection()` for the `CLIPBOARD` selection. It looks at the offered types and drops the copy when:

- it offers `x-kde-passwordManagerHint`, whatever its value. KeePassXC, Firefox and Chromium add that type to a secret, and no freedesktop specification defines one;
- the focus window's app is in `clipboard-skip-apps`. A selection does not say which app owns it, so this is a best guess, and the preferences say so;
- recording is paused;
- it is Kompas putting a history item or a snippet on the clipboard. `St.Clipboard` emits the signal inside the call, so `src/clipboard.ts`, the one module that writes, sets a mark around those writes. Other text that Kompas copies is kept like any copy;
- it is Mutter's own copy for an app that quit, which has lost the secret mark. Mutter sets that `Meta.SelectionSourceMemory` while it handles the null owner (`owner_changed_cb`). So a null owner sets a flag that an idle callback clears, and a memory source is dropped only while the flag is set. A screenshot, also a memory source, is kept.

Otherwise Kompas reads one type, the first offered of `text/plain;charset=utf-8`, `UTF8_STRING`, `text/plain` and `image/png`. Apps that copy an image offer PNG.

**Reading.** The handler calls `Meta.Selection.transfer_async` before it returns, because a later call could read a newer secret after an older check. It reads at most 1 MiB of text or 10 MiB of image, and drops a longer item. `St.Clipboard.get_content` has no limit and cannot be cancelled. A new copy, 5 seconds and `disable()` cancel a read, and nothing waits for a cancelled one, because a hung X11 app never ends it. Empty, blank, non-UTF-8 and NUL-holding texts are dropped, as are images with an invalid PNG header or more than 50 million pixels.

`ClipboardHistory` (`src/lib/clipboard-history.ts`) keeps the newest first, at most 50 items and 100 MiB together. A copy equal to an item moves it to the top. An item holds strings, numbers and the PNG's `GLib.Bytes`, never an actor or a texture.

**Lifetime.** GNOME disables Kompas while the screen is locked and enables the same `Extension` object after it. The history survives that (owner decision 2026-12-24), as the one exception to section 4.1. `disable()` disconnects the watcher and cancels every read, but the object keeps the items and the pause. `disable()` clears both when Kompas itself is being turned off: when `org.gnome.shell` no longer has its uuid in `enabled-extensions`, has it in `disabled-extensions`, or has `disable-user-extensions` on. Those keys have already changed when `disable()` runs. Turning the setting off clears both at once, or at the next `enable()` when Kompas was disabled then. Clearing the history keeps the pause.

**Privacy.** An app that does not mark a password gives Kompas no way to tell, and the preferences say this beside the switch. Items never reach a log, the pick history or a normal search, and reach the disk only when you choose Save as Snippet. The system may still swap memory out. `metadata.json` says that Kompas can keep a clipboard history, as the review guidelines ask. The preferences group has the switch and the apps to skip: each with a remove button and Undo, added from a searchable dialog of the installed apps, and listed by id when the app is gone.

**Known limits.** An X11 app that sends a very large item in parts makes Mutter hold all of it, whatever Kompas's limit (`src/x11/meta-x11-selection-input-stream.c`). Turning Kompas off while the screen is locked runs no code of Kompas, so the items stay until you log out or turn it on again.

Ground: `meta_selection_transfer_async` in `src/core/meta-selection.c`, `owner_changed_cb` in `src/core/meta-clipboard-manager.c` (Mutter 51.2), `src/st/st-clipboard.c` and `js/ui/extensionSystem.js` (GNOME Shell 51.2), `src/gui/Clipboard.cpp` (KeePassXC 2.7.10), `widget/gtk/nsClipboard.cpp` (Firefox 159.0) and `ui/base/clipboard/clipboard_ozone.cc` (Chromium 159.0.8154.115).

### 10.12 The clipboard view

Clipboard History is a command (section 10.1), listed only while the setting is on. It opens a view of its own in the popup, where typing searches what you copied (owner decision 2026-12-24).

**Two engines.** The view has a second `CombinedSource` that holds only the history source, which puts every match in one card without a heading, so no cut applies. No web search row, provider or empty state is part of it, so what you type there leaves Kompas nowhere. A small `Engine` wrapper switches between the normal engine and that of the view shown, and the popup knows only the wrapper. Each view of its own, this one and that of section 10.13, gives the wrapper its engine, its hint and its status line. Closing the popup returns to the normal view.

**Opening it.** The popup runs the command's action `show-history` itself, as for the preview (section 5.9): it stays open, keeps the paste session and empties the entry, whose hint becomes "Search clipboard history". A hotkey opens the popup in the view. Escape returns to the normal search, with or without text, and so does a new press of Backspace in an entry already empty. A repeated key of a held Backspace does not count. In an item's action list, both keys do what they do elsewhere (section 7.1).

**Rows.** They stand in one card without a heading. A text's row shows its first line with content, and an image's "Image, 1920 × 1080" beside its thumbnail, with the time since the copy as its description, in the words of the shell's `formatTimeSpan`. The limits on shown text are those of section 10.9. Typing keeps the texts that contain every word. A text is folded once, when added, and only its first 10,000 characters are searched, so a keystroke stays fast. An image matches when every word is part of "image" in the shell's language or in English. Without items the view says "Clipboard history is empty".

Thumbnails are decoded from memory for the rows on screen, one at a time and in a thread (section 5.9), and dropped when the view closes. An image that cannot be decoded keeps its icon, is logged by id and is not tried again.

| Action | What it does |
| --- | --- |
| `paste-clip` (default) | Puts the item on the clipboard and pastes it (section 7.2). An image in a terminal is only copied, with the fallback message |
| `copy-clip` | Puts it on the clipboard |
| `save-snippet` | For a text within the limit of section 10.9: adds a snippet named after its first line, closes the popup and shows "Saved as snippet, in plain text". A settings write that fails shows "Could not save the snippet" |
| `remove-clip` | Removes the item; the popup runs it and stays in the view |

Pasting or copying an item moves it to the top. None of these is recorded, because the history file would then hold what you typed, which can be part of a secret. An item's id is `clip:` and a counter.

**Leaving nothing behind.** A closed popup keeps its rows until the next search. So closing from this view, clearing the history and turning the setting off destroy the view's rows and empty the pane at once.

**Two more commands** are listed while the setting is on. Clear Clipboard History has the action `clear-clips`, which is not recorded, so Enter never runs it from the recent list. It shows the OSD "Clipboard history cleared". Pause Clipboard History is a switch with the badge On while paused, and shows an OSD as caffeine does (section 10.1). A pause lasts until you end it or log out.

### 10.13 Scripts

A script is a text file of your own that Kompas runs as a command (owner decisions 2027-01-01 and 2027-01-02, issue #306). `ScriptSource` (`src/sources/scripts.ts`) comes after the snippets, and its results have the kind `script`.

**Where they live.** Every file in `~/.config/kompas/scripts` (`GLib.get_user_config_dir()`) that you may execute is listed. A symbolic link counts as its target, under the link's name. Subfolders and names that start with a dot or end with `~` are skipped. Of more than 200 files, the first 200 by name are read, asynchronously when the popup opens, and again only when a file changed. What it shows can be out of date, and what it runs is checked again (section 10.15). Only regular files are opened, checked again on the open stream, and at most 64 KiB and one byte are read. A pipe swapped in can hold one GIO thread, never the main loop.

**Settings in the script.** The first 50 lines can hold settings in comments that start with `#`, `//` or `--`:

| Setting | Meaning |
| --- | --- |
| `kompas.title: Add to Groceries` | the name, or else the file name |
| `kompas.description: Adds a line to the list` | the description in the row |
| `kompas.keywords: shopping;food` | keywords, as for an app |
| `kompas.text: What to add` | it asks for text, with this hint |
| `kompas.output: message` | it shows one line of its output |

A title, description and hint pass through `displayName`, which also drops invisible format characters here, and are cut at 80, 200 and 80 characters. An unknown setting is ignored. Two scripts may share a title, and then the file name takes the place of the description.

**Finding one.** An approved script matches on its title, keywords and file name by section 6.1. It stands in the Scripts card, after Snippets, which lists at most 5. The heading and every script row have one fixed terminal icon, which no setting changes, so a script titled "Lock Screen" does not pass for the command. A script you have not approved (section 10.14) matches on its file name only. Its row shows that name and "Needs approval", and none of its settings, because nobody has looked at them. A file that cannot be approved is listed in the preferences window only.

**Running one.** Enter or a click runs an approved script, and for one that needs approval opens the approval dialog. A script that asks for text first replaces the results with a view of its own (section 10.12): the entry is empty and shows the hint, and one row says what Enter will do, with the title and the typed text. Enter on empty text does nothing, and Escape goes back. A script with an empty hint gets "Type the text". Kompas never fills it in, from the clipboard or your query. An approved script has Run, Set Alias… and Set Hotkey…, and one that needs approval only Approve…. Neither offers Show Preview.

**The text** is one line of at most 4 KiB in UTF-8. Line breaks and control characters become spaces, and direction marks go. The row shows each other format character as its code point, such as ⟨U+200B⟩, except the two zero-width joiners, and the script gets the text without them. The entry holds one character more than the limit (section 5.6), so a cut paste is still too long: the status line says so and Enter does nothing.

**Hotkeys and aliases.** The result id is `script:` and the file name (section 10.10). `resolve` answers for each name in the `scripts` setting, so a hotkey works before the popup was ever open. A hotkey of a script that asks for text opens the popup in that view. If you have opened the popup and typed by then, a message says "The script did not ask for text, because you are typing". A hotkey of a script that needs approval shows "This script needs approval in Kompas Preferences", and of one you may no longer execute "This script is not executable".

Nothing else runs a script: no search, no typing and no language mode (section 11).

**Privacy.** A run is not recorded: the history keys a pick by what you typed, which could be the script's text. The log never gets a script's title, file name, text or output; `loggableId` shortens a script's id to `script`.

Ground: <https://docs.gtk.org/glib/func.get_user_config_dir.html>. Raycast also reads settings from comments at the top of a script (<https://github.com/raycast/script-commands>).

### 10.14 Approving a script

Kompas runs a script only after you have seen its text and approved it, and asks again when the file changes (owner decision 2027-01-01, issue #306).

**What it protects against.** A file can arrive or change through a sync folder, a download or a `git pull`, and approval stops it from running unseen. It does not stop a program that already runs as you (section 4.9). It covers the one file, not the programs the script calls or the files it reads. The preferences window says so in plain words.

**The setting.** `scripts` is `a(ss)`: `(file name, SHA-256)`, one entry per file name. A script is approved when the checksum of its bytes equals the entry, so going back to an older version asks again.

**The window.** The preferences have a Scripts group with a button that makes and opens the folder, and a row for each file with its state: approved, new, changed since you approved it, or why it cannot run. An approval whose file is missing or not executable has a row that says so and offers Remove Approval, because no other place shows it. A file's dialog shows:

- its text, read-only, wrapped and with a caret, so a screen reader can read it line by line, with the number of lines;
- each stored line's number in a gutter outside the text, so nothing in the script can look like one, and wrapped lines stand in from it, so a long comment does not pass for a command;
- each invisible or direction character as its code point in a visible mark, and from the fifth combining mark of a run the same, also in a file name, because a long run draws over the lines above;
- punctuation, symbols and spaces outside ASCII in the same mark but as they are, because a full-width number sign starts no comment and a curly quote quotes nothing. Emoji have no mark;
- a warning for right-to-left letters, which can show in another order than stored (UAX #9);
- a warning for a word that mixes Latin letters with another alphabet, or has a mathematical or full-width letter (<https://www.unicode.org/reports/tr39/>). Scripts without spaces, such as Japanese, give none beside a Latin word. A whole word in another alphabet gives none either, so it can still pass for a Latin one;
- a warning when its first two lines set an encoding other than UTF-8 or ASCII, as Python reads it (<https://peps.python.org/pep-0263/>): with `unicode_escape` a comment can hold a line break, and run what follows;
- what it asks for and shows;
- Cancel, which has the focus, and Approve, which works once the visible area has held the last character.

The checksum is of the bytes the dialog shows, read once. There is no "approve all". Approving needs a press of the button: neither Enter as the dialog opens nor a hotkey approves anything. An approved row can take the approval back. Approving again shows the whole new text, not what changed, because Kompas keeps only the checksum. From the popup, the dialog opens through `prefs-request` with the kind `script` (section 10.10).

The shell cannot look into the preferences process, so the harness builds this group in a Gtk client of its own (`tests/shell/kompas-scripts-client.js`), driven with real keys.

**What cannot be approved.** A file is refused, with the reason, when:

- it is larger than 64 KiB, is not UTF-8 or holds a NUL character, so a compiled program is refused (owner decision 2027-01-02). A small script can start one, and approving it does not cover the program;
- it does not start with `#!`, because the kernel could not start it;
- its name has a control or direction character or is not UTF-8;
- another user owns it, or any user may write to it or to the folder.

Ground: <https://docs.gtk.org/glib/struct.Checksum.html>; `gtk_text_view_set_gutter` and `gtk_text_view_value_changed` in `gtk/gtktextview.c` (GTK 4.24.2), which redraws the view on a scroll but not the gutter; `pango_layout_set_indent` for the negative indent; execve(2); <https://docs.flatpak.org/en/latest/sandbox-permissions.html>.

### 10.15 Running a script

**The copy.** A file can change between check and run. Kompas reads the script once, compares the checksum of those bytes with the approval, writes them to a new folder `kompas/<random id>` under `$XDG_RUNTIME_DIR` that only you can open, and runs that copy with mode 0700. A file you may not execute does not run. `$0` is the copy's path, so a script finds files next to the original only by their full path (owner decision 2027-01-02).

**A service of its own.** A plain child process would stay in GNOME Shell's control group, and the shell's unit has `OOMPolicy=stop` by default, so one script killed for its memory could end the session. Kompas starts each run with `systemd-run --user --quiet` as a transient service in `app.slice`, and runs nothing when that fails. The unit is `kompas-script-<16 hexadecimal digits of the file name's SHA-256>-<the folder's random id>`, with the fixed description "Kompas script", because names and descriptions reach the journal. Its properties:

| Property | Why |
| --- | --- |
| `Type=exec` | a script that cannot start is reported |
| `CollectMode=inactive-or-failed` | a failed run leaves no unit behind |
| `TasksMax=4096`, `OOMPolicy=kill`, `OOMScoreAdjust=200` | a runaway script harms itself before the session |
| `IgnoreSIGPIPE=no` | pipes end as in a terminal |
| `PartOf=graphical-session.target` | a script that still runs stops at logout |
| `ExecStopPost=/usr/bin/rm -rf -- <the copy's folder>` | the copy goes when the run ends, also after a failed start |

systemd cannot start `ExecStopPost=` in a unit at its task limit, as after a fork bomb (section 13.4). Kompas then removes the copy of a run with output when `systemd-run` fails, and `enable()` any other.

The service gets the user manager's environment and your home folder as working folder, with empty standard input. Kompas starts `systemd-run` with its own error output silenced, or it would go to the journal.

**The text** is the script's first argument, `$1` (owner decision 2027-01-02). It goes after `--` with `--expand-environment=no`, so no shell and no systemd syntax reads it. Other users can see it while the script runs (proc(5)), and when the program running the script crashes, systemd-coredump(8) puts it in the journal.

**A script that only runs** has `StandardOutput=null`, `StandardError=null`, `KillMode=process`, so an app it starts stays open, and `RuntimeMaxSec=` of 24 hours as a backstop. What it leaves running is outside both limits. It keeps the user manager's time between the stop signal and the kill, because at logout or after 24 hours it may have a file to finish writing, and your other services get the same.

**A script that shows output** runs with `--wait --pipe`, `KillMode=control-group`, `RuntimeMaxSec=30` and `TimeoutStopSec=5`. Kompas reads its output in parts and stops the unit past 64 KiB, because `communicate_async` would keep all of it in the shell's memory. Error output is thrown away. The first line with content, cleaned as in section 10.13 and cut at 200 characters, shows as a notification with the script's title, because the OSD goes too soon to read a line. Its source is named Kompas, so output that imitates a system message shows where it is from. You asked for it, so the source's own `NotificationPolicy` shows it over a full screen app and in Do Not Disturb. It is transient, and a web address in it opens only when clicked. A nonzero exit, a passed limit or a failed start shows "The script failed", and a script without output shows nothing.

**One at a time.** Kompas marks a script as starting before its first `await`, asks systemd for its units that are active, activating, reloading or deactivating (`ListUnitsByPatterns`), and shows "This script is still running" when it finds a mark or a unit. That also holds after a screen lock. The mark goes when `systemd-run` returns. At most four scripts that show output run at once, marks included.

**`disable()`** cancels a run up to its start, which Kompas checks after every `await`, so nothing starts after it. It stops the units whose output Kompas waits for and destroys the notification source. A script that only runs goes on, also past a screen lock (owner decision 2027-01-01), because it is a program of yours in its own service. A unit that systemd had not started when the stop came ends after 35 s at most. Kompas removes a copy that got no unit, and `enable()` removes old copies with no running unit.

Ground: systemd-run(1), systemd.exec(5), systemd.service(5), systemd.kill(5), systemd-user.conf(5) and `org.freedesktop.systemd1(5)`; `gio/gsubprocess.c` (GLib 2.90.2); `js/ui/osdWindow.js` and `js/ui/messageTray.js` (tag 51.2). The shell's unit and these properties were tried on systemd 262, and section 13.4 tries them again.

### 10.16 Typed addresses and paths

An address or path that you type opens with Enter, in your browser or in the app for the file (issue #310). Kompas connects to nothing itself. Checking a path under an automounted folder, such as `/net`, can mount it, and that can make the kernel contact the host the path names (<https://docs.kernel.org/filesystems/autofs.html>). `TypedSource` (`src/sources/typed.ts`) is a source of its own, with the rules in `src/lib/typed.ts`. The text is trimmed. Text with a control or formatting character (`\p{Cc}`, `\p{Cf}`), and an address with white space or a backslash, gives no row. A path may hold the two zero-width joiners, which Persian words and emoji use in file names.

| You type | It opens | Position (section 6.4) |
| --- | --- | --- |
| `http://` or `https://` and any host, IPv6 in brackets too | That address | `first` |
| `localhost` or an IPv4 address | The same, with `http://` | `offered` |
| A host such as `example.org` | The same, with `https://` | `offered` |
| `/` or `~/` and a path that exists | The file or folder | `first` |

**A host** may have a port and a path. Without a scheme it counts when `Soup.tld_get_base_domain` finds a domain in it, so its ending is public, or when it is a public suffix with a dot, such as `gov.uk`. An address with a user name or password (`name@host`), or `%` in its host, is refused, because it can look like another site. A host with a non-ASCII character shows and opens in its ASCII form, so you see a letter that only looks Latin. No other scheme gives a row.

**In the Web card** the row stands above the web search (section 10.3), and is selected when nothing stands above it. Endings that files have too (`md`, `sh`, `py`, `rs`, `pl`, `so`, `cc`, `app`, `run`, `zip`, `mov`, `ml`, `mk`, `ps` and `pm`) wait for Down: `notes.md` is more often a file.

**A path** is checked with `query_info_async`, never blocking, because it can lie on a network folder that does not answer. Cancelling does not free the thread, so at most two checks run at once. A path in the folder being checked, that folder or one below it waits, so typing on in a hung folder takes one place and the other stays free. A folder further up does not wait. A newer text takes the place of one that waits, and an old answer is dropped. The row comes with the answer, and a path that does not exist gives none.

**Opening a path.** Enter opens a folder in Files and a file in the default app for its type. Kompas starts no file itself, but the default app can: Wine runs an `.exe`, and a software center installs a `.flatpakref`. So for a program, script, Java class library, disk image, package or desktop file, Enter runs Show in Files, and Open stands second. `src/lib/program-types.ts` lists the types by name, because the shared MIME database makes harmless types such as JSON a subclass of a program. A file without a default app counts as one of them. When Show in Files fails for such a file, Kompas opens its folder, where section 7.1 would open the file.

**Actions.** An address has Open and Copy. A path has Open, Show in Files and Copy Path, which do what section 7.1 says. They are actions of their own (`open-typed`, `copy-typed`, `show-typed`), so none is recorded, and the ids are `typed-address` and `typed-path`, so no text reaches the log. There is no alias or hotkey for them. When opening fails, the OSD says "Could not open" without the text, and the log gets the error's domain and code. `disable()` cancels the checks and the launch and drops late answers.

Ground: `launch_default_for_uri_async` as in section 10.3; `soup_tld_get_base_domain` in `libsoup/soup-tld.c` (libsoup 3.8.2) and `psl_latest` in `src/psl.c` (libpsl 0.23.1), which reads the local public suffix list and no network; `g_hostname_to_ascii` in `glib/ghostutils.c` and `g_file_query_info_async` in `gio/gfile.c` (GLib 2.90.2). The run dialog (`js/ui/runDialog.js`, tag 51.2) opens a path too, with blocking calls.

### 10.17 Do Not Disturb and Night Light

Two commands with a state (section 10.1), each the twin of a tile in the quick settings (issue #311).

| Command | On is | Listed when |
| --- | --- | --- |
| Do Not Disturb | `show-banners` of `org.gnome.desktop.notifications` is false | Always |
| Night Light | `night-light-enabled` of `org.gnome.settings-daemon.plugins.color` is true | `night-light-supported` of `global.backend.get_monitor_manager()` is true |

Kompas writes that one key, as the tiles do, and shows the OSD of section 10.1. Night Light can be on without a warmer screen, by day or while Settings shows it as disabled until tomorrow; the badge then says On, as the tile does. A key that an administrator locked (`is_writable()` is false) leaves the command out, and so does a missing schema: `Gio.SettingsSchemaSource` is asked first, because opening a missing schema throws. The names are those of the tiles. The open list follows both keys, their locks and `night-light-supported`.

### 10.18 Take a Screenshot

A command without a state that opens GNOME Shell's screenshot view, as "Take a Screenshot" in the overview does (issue #336; `src/commands/screenshot.ts`). Its id is `command:screenshot` and its action Open, so the history records it (section 8.2), and it takes an alias and a hotkey (section 10.10).

**Name and keywords** are GNOME's, read with the context `search-result` in the `gnome-shell` text domain, so they have GNOME's translations and are not in Kompas's catalog. The English ones match in every language.

**Opening.** Kompas calls `showScreenshotUI()`, as the screenshot key does. The system action `open-screenshot-ui` is not used: `activateScreenshotUI` only waits for the overview's `hidden` signal, so with the overview closed the view would open much later.

**The popup is not in the picture.** `ScreenshotUI.open()` takes the picture before it shows the view, painting the stage anew inside that call (`clutter_stage_paint_to_content`). A hidden actor is not painted, and the popup is hidden before an action runs (section 5.5), so Kompas waits for no frame.

**Over the overview** Kompas waits for `hidden`, as GNOME's action does, so the picture shows the desktop. The wait ends when the signal comes, when you open the popup again, which would else be in the picture, and in `disable()`.

**Listed** while `Main.screenshotUI` exists. GNOME binds the screenshot key in every mode but the login screen, and Kompas runs only in a user session. The lockdown key `disable-save-to-disk` leaves the view in place, and so the command.

Ground: `activateScreenshotUI` and `open-screenshot-ui` in `js/misc/systemActions.js`, `showScreenshotUI`, `ScreenshotUI.open()` and its keybindings in `js/ui/screenshot.js`, `_hideDone` in `js/ui/overview.js`, and `grab_screenshot_content` in `src/shell-screenshot.c` (tag 51.2); `clutter/clutter/clutter-stage.c` (Mutter 51.2).

## 11. Language mode

Language mode lets you type a sentence and have a local model pick one of Kompas's own commands. It runs against Ollama on localhost and is off by default. It confirms before it acts. It chooses only from the command modules of section 10 and cannot run an arbitrary command or shell string, nor a script of yours (section 10.13). It sends nothing off the machine (section 1.3). Issue #20 holds its design.

## 12. Build and toolchain

### 12.1 Language

Kompas is written in TypeScript only. GNOME Shell loads extensions as ES modules in GJS, so the popup, shortcut, window list and paste back must be JavaScript or TypeScript. Rust was considered and declined: a Rust helper would be a second program to build, package and run beside the extension.

Ground: <https://gjs.guide/extensions/overview/anatomy.html>.

### 12.2 Compile and types

esbuild transpiles each TypeScript file to one JavaScript file with the same path under `dist/`: no bundling, minification or renaming. The zip keeps the source layout, and its code stays readable, since esbuild only removes types and most comments. `gi://`, `resource://` and GJS built-in modules stay as imports. `extension.js` and `prefs.js` are separate entry points, and a module that `prefs.js` imports never imports `St`, `Clutter`, `Meta` or `Shell`. `gnome-extensions pack` takes only a default set of files, so `make pack` passes every other top-level entry of `dist/` with `--extra-source`.

Type definitions come from the `@girs` packages, starting with `@girs/gnome-shell`. TypeScript is pinned to the newest release that typescript-eslint supports.

Ground: the review guidelines (<https://gjs.guide/extensions/review-guidelines/review-guidelines.html>) ask for readable, unminified TypeScript output and keep `Clutter`, `Meta`, `St` and `Shell` out of preferences; <https://gjs.guide/extensions/development/typescript.html>; the default file list in `subprojects/extensions-tool/src/command-pack.c` (tag 51.2). Kompas is not published on extensions.gnome.org (section 1.3), so these rules are its quality bar.

### 12.3 Quality tools

`make check` runs these and exits non-zero when one fails:

- **tsconfig:** `strict` plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noPropertyAccessFromIndexSignature`, `useUnknownInCatchVariables` and `verbatimModuleSyntax`.
- **ESLint (flat config):** typescript-eslint's `strictTypeChecked` and `stylisticTypeChecked`, with `no-explicit-any`, the `no-unsafe-*` rules, `no-floating-promises` and `switch-exhaustiveness-check` as errors. `@ts-ignore` and `@ts-nocheck` are refused, `@ts-expect-error` needs a description and an `eslint-disable` needs a reason.
- **Biome:** formats the code, and the check fails on an unformatted file.
- **knip:** unused files, exports and dependencies.
- **Vitest:** the unit tests of code with no GNOME imports.

Some `@girs` types are `any`, such as `Main.pushModal`. `types/shell-types.d.ts` narrows each gap to the type the shell source shows, with a `NOTE:` citing the source and a `TODO(#26)` for the upstream fix. Versions are pinned in `package.json` and `package-lock.json`, and Dependabot proposes updates.

### 12.4 Container

All Node tooling runs in a Podman container whose `Containerfile` pins the Node version. No Node or npm package is installed on the host. The `Makefile` has the targets. `make install` installs the zip with `gnome-extensions install --force`, which also compiles the schemas. The running shell keeps the old code, because it imports an extension module once per process: log out and back in, or use the headless harness (section 13.2), to see a change. Any step that copies extension files by hand also runs `glib-compile-schemas --strict` on `schemas/`.

`make deps` installs with `npm ci` into a named volume and skips it while a stamp there matches `package-lock.json` and the Node version. The stamp is written only after a successful install, so an interrupted one runs again. A failed install runs once more, because the registry resets a download now and then.

Any package could turn hostile, and one runs code when it installs, builds or checks. So each container run gets no more than it needs. The install has a network and sees only `package.json` and `package-lock.json`. Every other run has no network. `check` reads the checkout and can't write to it, `build` can write to `dist/` alone, and `format` can write to the checkout, where `git diff` shows what it did, and never to `.git`, where a hook would run on your computer at the next commit. `make pack` runs on your computer and puts the names in `dist/` on a command line, so `scripts/check-dist.fish` first refuses a link and any name with other characters than letters, digits, dot, underscore and hyphen. The `node_modules` volume stays writable for the tools' caches. The built code is still code you run: this limits what a package reaches on the computer that builds Kompas, and the pinned lock file and the review of each update cover the rest.

Ground: `subprojects/extensions-tool/src/command-install.c` and `js/ui/extensionSystem.js` (tag 51.2).

## 13. Testing

### 13.1 Unit tests

Vitest covers the code with no GNOME imports, such as matching, ranking, history decay, merging and the engine's rules. The engine's rules for opening, closing and changing sources and the error containment of section 4.7 run against fake sources (sections 3.3 and 6.4). The tests are in `tests/`.

### 13.2 Headless shell harness

A test runs `gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800` under `dbus-run-session` with its own `HOME` and `XDG_*` folders, away from the developer's session. A test extension drives Kompas.

The checks are in `tests/shell/kompas-test@local/`, one file per topic, each exporting `[name, function]` pairs that `extension.js` runs in file order. Each function's opening comment cites its section here, and `scripts/checks/shell-checks.fish` fails when two checks share a name or one lacks that comment.

Every check sets up and restores its state and waits with a time limit, never a fixed sleep. Input comes from virtual devices made with `Clutter.Seat.create_virtual_device`, as the on-screen keyboard does. Rules of the harness:

- **Providers:** invented `.ini` files sit in a throwaway data folder first in `XDG_DATA_DIRS`. The invented Files provider takes the object path of the host's Nautilus provider and shadows it (section 6.3), and the host's other providers are listed in `disabled`, so no host app starts. A fake `org.freedesktop.FileManager1` runs on the throwaway bus.
- **Command services:** fakes run on the throwaway bus (`fake-service.js`).
- **Preferences window:** there is no session manager to pass the compositor's display to D-Bus activation, so each `OpenExtensionPrefs` check passes `WAYLAND_DISPLAY` with `UpdateActivationEnvironment` first.
- **Scripts (section 10.15):** a `systemd-run` stand-in on the `PATH` records Kompas's calls and fails others, such as `ptyxis-agent`'s. A fake `org.freedesktop.systemd1` serves the bus. Checks run only in this throwaway setup.
- **Web search:** an invented app, the default for `http` and `https` before the shell starts, records each address, and another each file (section 10.16).
- **Right to left:** a check sets the text direction on Kompas's popup root only, because `clutter_actor_set_text_direction` reaches every child and a new child takes its parent's. The shell reads its default once at startup; `--rtl` sets it (`rtl-checks.js`).
- **Failing code:** a check that makes an apps search throw patches the prototype of `AppSource`, imported by the file URI the extension system loaded, and restores it.
- **Paste back (section 7.2):** the checks paste into an invented Gtk 4 client and into Ptyxis running `cat` under `stty raw`. The headless shell has no keyboard device, so a second virtual keyboard stands in for the desktop's (`lookup_device_capabilities`), and a stand-in settles only after Kompas disposed its device.

**Waits** that people never need:

- A check that clicks a row first waits until the stage picks it, because a press sent before the next frame lands on the popup root (#124).
- `shortcut-toggles` waits until Mutter resolves the shortcut to a binding, which it does in an idle callback after `enable()` (#126).
- New Window on the window app starts a second copy of its client, which can map late, so the cleanup waits for both windows of each copy (#135).

**Running.** `make test` runs `scripts/test-shell.fish`, which builds the zip, installs it with the test extension and invented apps in a throwaway tree, and starts the shell in a clean environment. The script fails on a failed check, a run that does not finish in time, a `Clutter:ERROR` abort, `Bail out` or a JavaScript error from a `kompas*` extension. It also fails on a `Gjs-CRITICAL` logged after the last check (section 5.1), which names no Kompas file even when Kompas causes it, and on one whose stack names a `kompas*` file. A critical whose stack names only shell files passes, because the shell's `KeyboardManager` reads a disposed virtual device (`scripts/lib/shell-log.fish`). `KOMPAS_TEST_ONLY=<name>` runs one check; an unknown name fails the run.

After a run, the script stops every process whose environment carries the tree's `XDG_RUNTIME_DIR`, lazily unmounts what is mounted under the tree (gvfs and the document portal use FUSE) and removes the tree, because services a crashed shell activated outlive `dbus-run-session`. `--self-test-cleanup` ends the shell with SIGKILL after the first passing check and fails if a process, mount or tree is left.

With `--screenshots <dir>` the extension also saves the popup in the dark and light style, with animations off, because St animates style changes only while they are on. CI omits it.

Ground: `--headless` selects Mutter's headless native backend (`src/core/meta-context-main.c`). `clutter/clutter/clutter-actor.c`, `clutter-stage-view.c`, `clutter-context.c`, `src/core/keybindings.c`, `src/core/prefs.c` and `src/wayland/meta-wayland-seat.c` (Mutter 51.2). `js/ui/extensionSystem.js`, `js/misc/fileUtils.js`, `js/ui/keyboard.js` and `src/st/st-widget.c` (GNOME Shell 51.2). `agent/ptyxis-run-context.c` (Ptyxis 50.1).

### 13.3 Continuous integration

GitHub Actions runs every fish guard of `scripts/checks/` from one loop, so a new guard needs no workflow edit. `pot.fish` needs a newer gettext and runs in job `shell` (section 5.8). Job `check` runs `make check`, and job `shell` runs the harness in a `fedora:45` container, which can ship a newer point release than 51.2. It first removes `/run/systemd/seats`, because the image has that folder without a running systemd and `js/misc/loginManager.js` would then pick logind. That step lives in the workflow, never in the harness, which also runs on your machine. One required job named `conclusion` depends on all other jobs and fails unless each succeeded, so a skipped job fails it too.

Ground: the `needs` context and its `result` values in <https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#needs-context>; `js/misc/loginManager.js` (tag 51.2).

### 13.4 Scripts on a real systemd

`scripts/test-systemd.fish` starts a Podman container with systemd as its init and runs the copy and argument builder of `dist/` against a user manager in it (`scripts/systemd-test/`). The fork bomb and memory hog run only under the container's own limits, which the script tries with something harmless first. CI does not run it. Run it after `make build` when section 10.15 changes.

A user's slice may take 33 % of the tasks (`user-.slice.d/10-defaults.conf`). Under the container's limit that is less than a script's 4096, so the container's slice gets no limit of its own. The test does not run the extension, so no check covers a logout of a real GNOME session.

Ground: `--systemd=always` in podman-run(1); loginctl(1).

### 13.5 A second monitor and the use of apps

`make test` runs the harness plain, with `--rtl` and with `--monitors`. `--monitors` adds a second virtual monitor of 800 by 600, to the right of the first, and runs only `monitor-checks.js`, so the other checks keep one monitor. The checks turn the second monitor off and on with `ApplyMonitorsConfig` of `org.gnome.Mutter.DisplayConfig`. This run turns hot corners off, because a new virtual pointer's first motion lands at y 0.

For the order by use (section 6.6), the harness writes the shell's `application_state` file before the shell starts, with a use for two invented apps. The shell also counts a use for every app that ran, so the test extension keeps only the invented apps in `Shell.AppUsage.get_most_used()`, and apps that one check starts do not reorder the next.

Ground: `add_virtual_monitor_cb` in `src/core/meta-context-main.c` and `ApplyMonitorsConfig` in `org.gnome.Mutter.DisplayConfig.xml` (Mutter 51.2).

### 13.6 Speed

`scripts/measure.fish` runs the harness with the measurements of `tests/shell/kompas-test@local/measure.js` in place of the checks. It prints times and memory and judges none. CI and `make test` do not run it. All data is invented on each run (`measure-data.js`), in a typical and a large size.

A time ends at the first `after-paint` of the stage that shows the expected state. Each number comes from 55 runs, of which the first 5 are dropped, and each run starts at a random point of a frame. A measured key press goes through the input method, so it can span two frames. `enable()` is timed without the first import, the history read and Mutter's rebuild of the keybindings.

A headless run shows the cost of Kompas's code and how it grows with data. It does not show the paint cost on your monitors, the wait for the display, a cold disk cache or the load of your apps and other extensions.

Ground: `clutter/clutter/clutter-stage.c` (tag 51.2).

## 14. Releases

Releases are the GitHub milestones, and each milestone's description says what it holds. Language mode (section 11) has no milestone yet.
