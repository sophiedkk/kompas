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

- Publishing on extensions.gnome.org. Its review guidelines say "Extensions must not be AI-generated" (<https://gjs.guide/extensions/review-guidelines/review-guidelines.html>). They allow AI as a learning aid or a development tool such as code completion, and most of Kompas is written with an AI assistant, as the README says. Kompas is installed from a zip.
- Sending data off the machine. The web search row (section 10.3) hands an address to your browser when you pick it, as a quick link does (section 10.7), and Kompas itself connects to nothing. A script of yours (section 10.13) is your own program and can do what you can. The optional language mode (section 11) talks to localhost only.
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
    Popup["Popup UI (St widgets, keyboard, preview pane)"] -->|typed text| Engine
    Engine["Query engine (ask, merge, rank)"] --> Popup
    Engine --> Apps["Apps (Shell.AppSystem)"]
    Engine --> Windows["Windows (Meta.Display)"]
    Engine --> Providers["Search provider client (D-Bus)"]
    Engine --> Commands["Command modules (v0.4.0)"]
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

- **Popup UI:** draws the entry and the result list with Kompas's own `St` widgets and handles the keyboard. Section 5.9 has its preview pane.
- **Query engine:** `CombinedSource` opens and closes a list of sources with the popup, sends the typed text to each, merges the answers by the place each result asks for, ranks them and hands the list to the popup. Sources share one interface (section 6.4), and the engine names none of them.
- **Pick history:** one JSON file that records what you picked for which prefix (section 8).
- **Action runner:** a role, not a module. The popup closes and calls the result's own `activate` with the chosen action: open, copy, or paste back into the previous window (section 7).
- **Command modules:** `CommandSource` lists the commands of its modules, each a result that switches a setting or opens a window (section 10).
- **Language mode:** an optional local model that maps a sentence to one of Kompas's own commands (section 11). It is off by default.
- **Preferences window:** a libadwaita window that edits the settings (section 9).

Ground: the file layout (`extension.js`, `prefs.js`, `metadata.json`, `schemas/`) comes from <https://gjs.guide/extensions/overview/anatomy.html>. No specification governs the split into these components: our own design.

### 3.3 Source layout

Code that needs no GNOME import (matching, ranking, history arithmetic, query merging) lives in modules that Vitest can load. Code that imports `gi://` or `resource:///` modules stays in thin adapter modules that call the plain code. Declaration files live in `types/`, outside `src/`, so the per-file transpile (section 12.2) does not turn them into empty modules. This split lets unit tests cover the logic without a shell (section 13).

Ground: No specification governs this: our own design.

## 4. Extension lifecycle

### 4.1 Enable and disable

`enable()` creates every object, connects every signal and adds every main loop source. `disable()` undoes all of `enable()`: after it returns, nothing of Kompas runs. Module scope and the `Extension` constructor create no GObject (no `Gio.Settings`, no `St` widget) and connect no signal. Static data and built-in types such as `Map` are allowed, and anything they hold is cleared in `disable()`. There are two exceptions. The clipboard history survives a screen lock (section 10.11), and a script that shows no output runs on in a service of its own (section 10.15).

When a step of `enable()` throws, `enable()` undoes the steps that ran and rethrows. The shell catches the error, logs it and sets the extension's state to ERROR without calling `disable()` itself, so partial work would otherwise stay connected.

Ground: the review guidelines at <https://gjs.guide/extensions/review-guidelines/review-guidelines.html> require that an extension creates nothing before `enable()` and that `disable()` destroys every object, disconnects every signal and removes every main loop source. `_callExtensionEnable` in `js/ui/extensionSystem.js` (tag 51.2) shows the error path.

### 4.2 Resources that `disable()` releases

- Every signal connects with `emitter.connectObject(..., tracker)` and disconnects with `emitter.disconnectObject(tracker)` for each emitter (section 4.3).
- Every actor Kompas adds is destroyed.
- Every `GLib.timeout_add` and `GLib.idle_add` source is removed, the waits of a command's OSD (section 10.1) among them.
- Every bus name watch is removed with `Gio.bus_unwatch_name`, and the caffeine inhibitor is given back (section 10.5).
- The shortcut and the hotkey slots (section 10.10) are removed with `Main.wm.removeKeybinding(name)`.
- The clipboard watcher's signal, reads and timers (section 10.11).
- The services whose output Kompas waits for, their notification source, and the reads of scripts (section 10.15).
- The notification of the first run is destroyed with its source, and a pending decision about it is dropped (section 4.8).
- The popup's modal grab is released, and the popup is removed from the chrome before it is destroyed (section 5.5).
- Every `Gio.Cancellable` is cancelled: the provider calls of section 6.3 and the index queries of section 6.5 (also on close), the index connection, the pane's reads of sections 5.9 and 5.13 (also on close), the history read and write of section 8.2, the web search launch of section 10.3 and the proxies and writes of section 10.5.
- Every virtual input device (section 7.2) is dropped and its field set to null, after its signals are disconnected.
- Every `Gio.Settings` object is disposed with `releaseSettings` (`src/release-settings.ts`), Kompas's own last.

A `Gio.Settings` object that the garbage collector frees can freeze the process for good (issue #333). The collector holds the lock of the GJS toggle queue and waits for the lock of the settings backend, which the dconf thread holds while it reports a change and waits for the first lock. `run_dispose()` takes the object off the backend's list outside the collector. So Kompas disposes each one it creates as soon as it is done with it, also those of a single read (sections 6.5 and 9.2) and the preferences window's.

`enable()` registers an undo for each resource as it creates it, in an `UndoList` (`src/lib/undo.ts`), and `disable()` runs the list newest first, so the order of `disable()` follows the order of `enable()`. An undo that throws is logged without user data and does not stop the rest. The same list releases the partial work when `enable()` throws (section 4.1).

The order matters in three places. The shortcut goes first, so it cannot open a popup that is being destroyed. The popup goes before the paste-back module, because closing the popup ends its paste session (section 7.2). The history closes after everything that can record a pick (section 8.2). Otherwise the order is free.

Ground: `g_settings_backend_watch_weak_notify` and `g_settings_backend_dispatch_signal` in `gio/gsettingsbackend.c` (GLib 2.90.2), and `update_heap_wrapper_weak_pointers` and `wrapped_gobj_toggle_notify` in `gi/object.cpp` (GJS 1.90.0). `Main.wm.addKeybinding` and `removeKeybinding` are in `js/ui/windowManager.js` (tag 51.2). `removeKeybinding` calls `allowKeybinding(name, Shell.ActionMode.NONE)` when the display removes the binding, so Kompas does not call `allowKeybinding` itself for a binding it added this way.

### 4.3 Signal trackers

Each owner keeps a tracker per lifetime, so ending a lifetime disconnects only its own signals. The extension tracks the settings it watches for as long as it is enabled. The popup keeps one tracker for its own lifetime and one for the signals that live only while it is open, and closing the popup disconnects only the second. The shortcut and app modules keep their own. A paste back keeps one per wait (section 7.2), because that wait runs after the popup has closed.

A tracker is a `SignalTracker` (`src/signal-tracker.ts`). The shell's `connectObject` and `disconnectObject` work per emitter: `emitter.disconnectObject(tracker)` disconnects that emitter's signals for the tracker, and there is no call that disconnects every emitter at once. So `SignalTracker` keeps the set of emitters it connected, and `disconnectAll()` disconnects each one. Kompas uses `connectObject` because the shell installs it on `GObject.Object.prototype` for all code in the shell process (`js/ui/environment.js`), so it is part of the environment every extension runs in. The shell's `EventEmitter` class (`js/misc/signals.js`), the class of `Main.extensionManager`, has it too. `TransientSignalHolder` is a class that only the internal module `js/misc/signalTracker.js` exports, so Kompas does not import it.

`prefs.js` runs in the separate preferences process (section 9.2), where `connectObject` does not exist. There it connects with plain `connect()` on widgets and settings that the window owns. On the window's `close-request` it disconnects its handlers on the settings object, removes its `Gio.Settings.bind()` bindings with `Gio.Settings.unbind()` and cancels the `ListExtensions()` call that may still run; the widgets' own handlers end with the widgets.

Ground: `connectObject` and `disconnectObject` in `js/misc/signalTracker.js`, installed by `js/ui/environment.js` (tag 51.2); the preferences host in `org.gnome.Shell.Extensions.src.gresource` (51.2) has no signal tracker. No specification governs the trackers per lifetime or `SignalTracker`: our own design. A single shared tracker disconnected the extension's long-lived signals on every close in the Search Light fork.

### 4.4 Re-entrant handlers and state

- A handler for input or key focus changes no actors when the change can re-enter the same handler. It marks the state first, disconnects the handler, and then changes the actors, or it defers the change to an idle callback.
- `open()` and `close()` are safe in any order, including both in the same tick.
- `close()` sets the `closing` state before it changes any actor, so a second call returns at once.
- The popup's state (`closed`, `open`, `closing`) is a UI state, not a lifecycle guard. The gjs.guide best practices advise against flags like `_destroyed` that guard against improper lifecycle calls: an object is destroyed once and set to null afterwards, and Kompas follows that. `Popup#destroyed` is the one exception: at shell exit the layout manager destroys `uiGroup`, whose `destroy` handler destroys the popup while its entry menu's BoxPointer still exists (section 5.1), and `disable()` can call `destroy()` again afterwards, so the flag makes the second call a no-op.

Ground: <https://gjs.guide/extensions/review-guidelines/best-practices.html> for lifecycle flags. No specification governs the popup state: our own design, from the shell abort recorded in section 1.2.

### 4.5 Timers

A timer callback that throws is logged and dropped. It never stops the timer or leaves a source behind.

Ground: No specification governs this: our own design.

### 4.6 Signal names and logging

- Check every GNOME Shell signal name in the source before you connect to it. A wrong name fails without an error. The `Overview` class emits `showing`, `shown`, `hiding` and `hidden` (`js/ui/overview.js`, tag 51.2), not `overview-showing` or `overview-hidden`.
- Logs carry result ids and counts. They never carry typed text or clipboard contents.

Ground: for signal names, `js/ui/overview.js` (tag 51.2). For logging, no specification governs this: our own design.

### 4.7 Errors from sources and actions

The popup searches on every keystroke and activates a result on Enter or a click, inside its key and button handlers, so an exception there would reach the shell's event handling. `CombinedSource` runs every call to a source (`open`, `search`, `answer`, `resolve` and `close`) through `contained` in `src/lib/contain.ts`. A call that throws is logged as `<source name> <call> failed` and adds no results, and the other sources still open, answer and close. `Popup` closes before it activates a result (section 5.5), and an `activate()` that throws is logged as `activating <result id> failed`, so the popup stays closed.

A log line names the error and its top stack frame by file name, and leaves out the error message, because a message can carry typed text (section 4.6). A provider chooses its own result ids, and an id can hold the search terms, so a provider result is logged as `provider:<desktop id>` only. Provider calls keep their own handling (section 6.3): they log the D-Bus error name, never its message.

**A shell that changed.** A static import of a name or a library that is gone stops the whole extension from loading. So a part that one feature needs is looked up where that feature uses it: `showScreenshotUI` (without it, no Take a Screenshot), `formatTimeSpan` (no age in a row), the class `NotificationPolicy` (no line of a script's output), and the libraries GnomeDesktop (no new thumbnails), libsoup and Tsparql. ESLint refuses the static imports. The check `shell-api` runs first and names each undocumented part of the shell that is gone. On closing, each step of the popup runs even when another throws, so its layer over the screen always goes. Mutter ends the grabs of an actor that is hidden (`clutter_actor_clear_grabs` in `clutter/clutter/clutter-actor.c`, Mutter 51.2), so the session gets its keys back even when `popModal` fails. An opening that throws closes the popup.

Ground: no specification governs this: our own design. Result identifiers "may be chosen freely by the provider" (`GetInitialResultSet` in `data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml`, tag 51.2).

### 4.8 The first run

Nothing on the screen tells you how to open Kompas, so the first time it runs it says so once, in a notification (issue #312). The title is "Kompas Is Ready" and the text names the shortcut: "Press Super+K to open it". Kompas builds that name from the accelerator text: the names of the modifiers, then the character the key gives, or the key's own name when it gives none. When the check of section 5.4 finds another shortcut with the same keys, the text is "Another shortcut also uses Super+K. Choose a different one in the settings". When no shortcut is set, or Mutter refused it, the text is "Choose a shortcut in the settings to open it". The button Settings opens the preferences, and a click on the notification opens the popup. Both first close the calendar and hide the overview, as the shell's own notifications do, and then open from an idle callback, which `disable()` removes (section 4.4). The popup stays open as the overview finishes hiding (section 5.5). It has normal urgency, so Do Not Disturb keeps it in the list without a banner.

Kompas decides once the read of the pick history ends (section 8.2), because that read tells whether there was a file. `disable()` before that changes nothing. The key `welcome-shown` (section 9.1) records it. Kompas sets the key before it shows the notification, so a crash or a second `enable()` never shows it twice, and a screen lock or an update does not either. Someone who updates has no such key yet. Kompas counts somebody as returning when the history file exists or when any key of its schema has a value of its own (`get_user_value`). The default is a letter because `/` needs Shift on layouts such as the German one. Earlier releases opened with Super+/, and a new default also reaches everyone who never chose a shortcut. So a returning user without a shortcut of their own gets the same notification with the title "Kompas Has a New Shortcut" (issue #334), and one who chose a shortcut gets none. Somebody who used an earlier release, never picked a result and never changed a setting counts as new. The headless harness (section 13.2) sets the key before it starts the shell, and the checks of this section make a first install of their own.

`disable()` destroys the notification's source, and with it the notification. The source destroys itself when its notification goes, so Kompas drops its reference on the source's `destroy` signal.

Ground: `Source`, `Notification` and `MessageTray.add` in `js/ui/messageTray.js`, and `activate` in `js/ui/notificationDaemon.js` (tag 51.2); `g_settings_get_user_value` in `gio/gsettings.c` (GLib 2.90.2). No default in the schema files of GNOME Shell and Mutter 51.2, gnome-settings-daemon 51.1 and gsettings-desktop-schemas 51.0 uses Super+K. No specification governs the text or who counts as new: our own design.

### 4.9 What Kompas protects

**What it protects.**

- Kompas runs a command or a script, opens a result and pastes only after you press Enter, click or press a hotkey. Typing only searches. That can start a search provider's service, as in the overview, and looks up a path that you type, which can mount a network folder (section 10.16). With the preview open, selecting a file reads it, and can make a thumbnail and store it in the shared cache (section 5.13).
- A script runs only while its bytes are the ones you approved, from a private copy of them (sections 10.14 and 10.15).
- Kompas writes no typed or copied text, script name or script output to the log. The pick history keeps on disk what you typed to pick a result (section 8.2).
- The clipboard history is off by default. It stays in memory, except an item that you save as a snippet.
- A script runs in a service of its own with a task limit, so one that runs wild harms itself before your session. One that shows output also has a time limit and an output limit.

**Whom it trusts.**

- The system.
- Programs that already run as you.
- Installed apps and their search providers, which get what you search for, as in the overview.
- You, when you approve a script.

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

Ground: `metadata.json` names no session mode, so the extension system disables Kompas in `unlock-dialog` (`js/ui/extensionSystem.js`, tag 51.2). No specification governs what Kompas protects: our own design.

## 5. Popup and keyboard

### 5.1 Own widgets, no overview actors

The popup is a tree of Kompas's own `St` widgets. Kompas adds it once with `Main.layoutManager.addTopChrome(actor)` when it builds the popup, hidden, and removes it with `Main.layoutManager.removeChrome(actor)` right before it destroys it on disable. Opening the popup raises it to the top of `uiGroup`, because chrome added after Kompas started sits above it, and shows it; closing hides it. A hidden actor is never picked, so the closed popup takes no input, and on GNOME Shell 51 the layout manager's `_updateRegions` sets only struts, which the popup does not affect. The popup stays on the stage while it is closed because the shell does not disable extensions when it exits (`ExtensionManager` in `js/ui/extensionSystem.js` handles `shutdown` only to delete its disable file): a popup off the stage is held only by JavaScript, so GJS's final sweep destroys it, and the `destroy` handler that `ShellEntry.addContextMenu` connects on the entry then runs during the sweep, which GJS blocks with a critical (issue #142, owner decision 2026-12-20). On the stage, the popup goes when the layout manager destroys `uiGroup` in its `shutdown` handler. Kompas destroys the popup from `uiGroup`'s `destroy` signal, which runs before Clutter destroys the children: the entry menu's `BoxPointer` sits in `uiGroup` too, and the entry's `destroy` handler destroys the menu, which needs it. Kompas never reparents `Main.overview.searchEntry` or the search controller, and never overrides a `Main.overview` method or `SearchResult.prototype`.

Ground: `addTopChrome`, `removeChrome`, `_trackActor` and `_updateRegions` in `js/ui/layout.js` (tag 51.2); `addContextMenu` and `EntryMenu` in `js/ui/shellEntry.js` (tag 51.2); the `destroy` signal with `G_SIGNAL_RUN_CLEANUP` and `clutter_actor_real_destroy` in `clutter/clutter/clutter-actor.c` (Mutter 51.2); `Main.uiGroup` is an alias of `Main.layoutManager.uiGroup` (`js/ui/main.js`). No specification governs the rule against overview actors: our own design, from the failures in section 1.2.

### 5.2 Look

The popup follows the shell theme, without blur.

Apps and commands are tiles in the row of icons (section 5.12). Any other result is a row of one line: its own icon, its name and its description, which is dimmed and has the size of the name (section 5.10). The description is the owning app's name for a window, the desktop file's `Comment` for an app (`get_description()`, GLib tag 2.90.2), and what Enter does for a command (section 10.1); a tile does not show it. The dimming is the label's opacity (70%), because St's CSS has no opacity property (`src/st/st-theme-node.c`). The list scrolls when it is taller than `list-rows` units (section 9.1). The scroll bar sits 0.5em beside the rows (`src/st/st-scroll-view.c`), because an overlaid bar, as in the overview (`SearchResultsView`, `js/ui/search.js`), would cover the selected row.

**Card headings.** A card's heading (section 5.10) is `kompas-group-header`: a 1.65em `St.Icon` and a bold `St.Label`. A provider's heading shows the app's `get_icon()`, or `application-x-executable`, and its name, as in the overview (`ProviderInfo`, `js/ui/search.js`).

A heading's role is `Atk.Role.HEADING`, "a heading for content which follows it" (`atk/atkobject.h`, at-spi2-core 2.62.2), set as `accessible-role` (Mutter 51.2); section 5.15 names it. The card's rows get no relation to it, because ATK has none from an item to its heading (`atk/atkrelationtype.h`). The shell's menu section header uses `Atk.Role.SEPARATOR` (`js/ui/popupMenu.js`, tag 51.2), which only divides and names nothing.

**Accessible names.** Every element a screen reader reaches has a short name (HIG, <https://developer.gnome.org/hig/guidelines/accessibility.html>). The entry's text is named "Search", and in the clipboard view by its hint: St only relates a hint as a description (`update_hint_relation`, `src/st/st-entry.c`) as for the overview's entry. Section 5.12 names a tile. A result row, and the header of the action list, sets `label_actor` to its name label and a `DESCRIBED_BY` relation to its description label and its badge, as `ListSearchResult` does (`js/ui/search.js`); an action row sets `label_actor` to its action label, which St turns into a `LABELLED_BY` relation (`src/st/st-widget.c`). The row's own accessible name stays empty (`st_button_accessible_get_name`, `src/st/st-button.c`), so the relation is read.

**Actions button.** When its result has more than one action, the selected row ends with a round button showing `view-more-symbolic`, after the text and any badge (owner decision 2026-12-23, issue #229). Every row with several actions keeps its 2em of room, so nothing shifts as the selection moves; other rows keep none. On a tile it is 1.6em and stands in the top corner (section 5.12). It has the shell's `button` class, plus an accent ring on hover, as that hover colour nearly matches a selected row.

**Badge.** A command with a state has a label under its tile's name, "On" or "Off" (section 10.1), and a result found by its alias has the alias. In a row it ends the row and sets no ellipsis, so its minimum width is its text and the description shrinks first (an `St.Label` ellipsizes by default, `src/st/st-label.c`). Section 10.1 has its colours.

**Sizes.** The box is `popup-width` em wide (section 9.1), every size is in em and `StIcon` reads `icon-size` as a length (`src/st/st-icon.c`), so the popup scales with the text: `text-scaling-factor` sets Clutter's `font-dpi` (`update_font_dpi`, `src/backends/meta-settings.c`, Mutter 51.2), which St converts em through (`get_length_from_term`) and restyles on (`st_theme_context_changed`). Kompas has no size setting: the HIG asks for few (<https://developer.gnome.org/hig/principles.html>). The entry is a plain `StEntry` without the `search-entry` class, which is always dark (`%system_entry` with `$always_dark: true`, `_drawing.scss`).

**Text sizes.** Beside 1em there are four, as the HIG asks for few (<https://developer.gnome.org/hig/guidelines/typography.html>). Secondary text is 0.85em: badges, counts, descriptions below a name, a narrow heading and the preview's details and file text. So a file's text shows fewer lines than section 5.13 allows. A card's heading is 1.1em, between a result's name and the entry (owner decision 2026-12-20, #170). The entry and the preview's name are 1.15em, and an answer is 1.6em.

**Entry icons.** The entry has the overview's two icons (`src/entry.ts`, following `_onTextChanged` and `reset` in `js/ui/searchController.js`): `edit-find-symbolic` and `edit-clear-symbolic`. The clear icon is set on `text-changed` only while the entry holds text, because `StEntry` keeps room for a hidden secondary icon (`st_entry_allocate`, `src/st/st-entry.c`). A click on it empties the entry (`secondary-icon-clicked`), which shows the empty state (section 5.7); `text-changed` removes the icon inside that handler, as in the overview (section 4.4).

**Bold match.** The name shows the matched part of the name in bold. The overview's `Highlighter` (`js/misc/util.js`) bolds the description and does not fold accents, so Kompas bolds names with its own ranges. `matchRanges` in `src/lib/match.ts` finds it as ranking does (section 6.1): the start of the name, else the first word start, else the first occurrence. A match on another field (section 6.1), a window's app name or a command's English name bolds nothing. Folding (NFD without combining marks) changes a name's length, so each folded index maps back to its source character; a combining mark joins the letter before it. Provider terms stay whole (6.1). The row calls `clutter_text.set_markup` (`clutter/clutter/pango/clutter-text.c`, Mutter 51.2), which keeps the label's `text` the plain name for screen readers.

**High contrast.** The description is not dimmed and the names of rows are bold, as the shell's `.list-search-result-title` is (`_search-results.scss`). A row's match is then underlined too; a tile keeps bold for the match alone. Extension stylesheets have no high-contrast variant (`_loadExtensionStylesheet`, `js/ui/extensionSystem.js`), so Kompas reads `St.Settings.get().high_contrast` (`src/st/st-settings.c`) and sets the class `kompas-high-contrast` on the box. It does so on open and on `notify::high-contrast` (open popup's tracker, section 4.3), the signal the shell reloads its theme on (`js/ui/main.js`). For the same reason `getStyleVariant()` sets `kompas-light` on open and on `notify::color-scheme`.

**Direction.** Each one-sided padding or margin in `stylesheet.css` is an `:ltr` and `:rtl` pair, as in `_popovers.scss` (`st_widget_get_theme_node`).

The description follows the name as in `ListSearchResult` (`js/ui/search.js`). GNOME Shell citations are tag 51.2. No specification governs the row layout, the sizes, the icons, the actions button, the opacity, the `kompas-high-contrast` class, which occurrence is bold, bolding provider results, the heading's size or the badge's look: our own design.

### 5.3 Position

The popup sits horizontally centred in the upper third of the monitor you work on (issue #308). Kompas chooses it each time the popup opens, before the grab moves the key focus: the monitor of `global.display.focus_window`, and when no window has the focus or `get_monitor()` gives -1, the one with the pointer (`global.display.get_current_monitor()`). While the overview is open or opening it is the primary monitor, where the overview has its own search. `Main.overview.visibleTarget` tells, because `visible` stays true until the closing animation ends, and a popup opened from a hotkey or a notification closes the overview first. An index that `Main.layoutManager.monitors` does not hold gives the primary monitor, and without any monitor the popup does not open. While it is open, the popup tracker listens to `monitors-changed` on the layout manager. The numbers of the monitors can change then, so Kompas chooses again by the same rule and moves the popup.

Every size that depends on a monitor (sections 5.9 and 5.10) uses this one. The OSD of an action (sections 7.2 and 10.1) shows on the monitor the popup was on, and after a hotkey on the one the rule gives. Kompas keeps the index when the popup closes, and one that is gone by then gives the primary monitor. The top edge of the box with the entry sits at one sixth of the monitor height, set as a fixed position because St resets margins from the theme. The entry keeps its position and the results grow downward.

Ground: `_monitorsChanged` in `js/ui/layout.js` and `OsdWindowManager.showOne` in `js/ui/osdWindow.js` (tag 51.2); `meta_display_get_current_monitor` in `src/core/display.c` and `meta_window_get_monitor` in `src/core/window.c` (Mutter 51.2). The shell's own dialogs open on the pointer's monitor (`js/ui/modalDialog.js`). Following the focused window first is our own design, because you open Kompas from the keyboard.

**Height.** The popup ends above the bottom of the monitor's work area, with 1em to spare, whatever `list-rows` asks for. `fitHeight` in `src/popup-layout.ts` takes the room below the entry, less the box's padding and any status line, and `listRoom` in `src/lib/size.ts` gives the list at least one unit of 3.75em. A longer list gets that room as its `max-height` and scrolls, with the selected row in view (section 8.1). The height is computed from what the entry and the status line want, before the allocation, so the first frame fits. The room is computed anew with the width and with each change of the status line. The preview pane ends where that room does. Where it is low, the picture takes at most 45% of it, so the name and details keep theirs, and lines that still do not fit are cut off. The stylesheet's `height` is a minimum too (`st_theme_node_adjust_preferred_height`, `src/st/st-theme-node.c`, tag 51.2), so Kompas sets the height itself. No specification governs the margin, the minimum or the share: our own design.

### 5.4 Shortcut

The shortcut is the GSettings key `kompas-toggle` with the default `['<Super>k']` (owner decision 2027-01-02). No schema default of GNOME uses it. Kompas registers it with `Main.wm.addKeybinding(name, settings, flags, modes, handler)` and the flag `Meta.KeyBindingFlags.IGNORE_AUTOREPEAT`, so holding the key toggles the popup once.

`modes` is `Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP`. The shell blocks a binding unless its modes include the current `Main.actionMode`, so a mode missing from this list blocks the shortcut in that state. `POPUP` is the mode the open popup sets (section 5.5), which lets the same shortcut close it.

The binding name is global to the compositor, so it carries the `kompas-` prefix. `addKeybinding` returns `Meta.KeyBindingAction.NONE` when the name is already registered; Kompas then logs the failure and runs without a shortcut.

Another extension or GNOME itself may already use the keystroke. Mutter accepts two bindings with different names on the same keystroke and reports nothing, so Kompas checks for a clash itself.

GNOME's own shortcuts are the schemas and custom shortcuts listed in section 9.2, compared with the normalising rules of that section (`src/lib/accelerator.ts`). Kompas opens each installed schema once in `enable()`, logs a clash with any of its keys, and checks again on the `changed` signal of each schema, of each custom shortcut and of its own keys, `kompas-toggle` and the hotkey slots (section 10.10); a change of the media-keys key `custom-keybindings` reopens the custom shortcuts. Each of its keys is compared with these and with its earlier keys. Each clash is logged once per `enable()`, as the accelerator, Kompas's key and the holder: the schema id and key, or `custom shortcut` and the last part of its path. The custom shortcut's name and command are never logged, because they are the user's text. The clash matters because Kompas wins it in silence: gnome-settings-daemon grabs its media keys and custom shortcuts through the shell's `GrabAccelerators` D-Bus method, which ends in `meta_display_grab_accelerator`. That function refuses a keystroke that a keybinding already holds, so a custom shortcut set after Kompas has its key never fires. When the grab came first, both sit in Mutter's binding table, and `reload_combos` indexes them in the order of a `g_hash_table_foreach` walk: `index_binding` lets the one indexed last take the keystroke, so which one wins is not defined and can change at any later rebuild. Between two keybindings, such as Kompas and a shell keybinding, the same walk decides, so neither is sure to hold the keystroke. On `enable()` and on each `extension-state-changed` signal of `Main.extensionManager` (through the long-lived tracker), Kompas reads the keybindings of every active extension with the scan of section 9.2 and logs the uuid of an extension that holds the same keystroke, once per uuid. The shell shows no notification; the preferences window shows the clash.

The extension scan is `ExtensionShortcuts` in `src/shortcuts.ts`, and `src/lib/extensions.ts` picks what it reads. The functions that open the schemas and read their values live in `src/shortcut-sources.ts`, which imports only Gio and GLib, so the preferences window (section 9.2) reads the same bindings with the same code; the shell asks them for no labels. Kompas lists the extensions with `getUuids()` and `lookup(uuid)` and keeps each one whose `state` is `ACTIVE` and whose `metadata.json` names a `settings-schema`, skipping its own uuid. It opens that schema the way `getSettings()` does: from the extension's `schemas/` folder with `Gio.SettingsSchemaSource.new_from_directory(path, default, false)` when the folder exists, otherwise from the default source. One extension is one binding, named `extension <uuid>`, that holds the values of all its `as` and `s` keys, so two keys on Kompas's keystroke still give one log line. A schema stays open while its extension is active, and Kompas reads its values at each check. A schema Kompas cannot open (an uncompiled `schemas/` folder, a missing schema) is logged once per `enable()` as `cannot read the settings schema of extension <uuid>`, without the GLib message, because that message carries the extension's path. A normal form spells its modifiers in angle brackets, so a plain string value such as `super+slash` never matches a keystroke with modifiers.

The portal scan is `PortalShortcuts` in `src/shortcuts.ts`, and `src/lib/portal.ts` reads the values. Kompas opens `org.gnome.settings-daemon.global-shortcuts` once in `enable()`, skipped when that schema is not installed, and opens the relocatable settings of each app id in its `applications` key (section 9.2). An app id whose path GSettings would refuse (empty, or giving `//`) is skipped, because the app wrote it. A `changed::applications` signal reopens the app settings, a `changed::shortcuts` signal of an app checks again, and the app settings use a tracker of their own, which a reopen or `destroy()` releases, beside the watcher's tracker for the global settings. Each shortcut is one binding, named `app <app id> shortcut <shortcut id>`. The shortcut's `description` is never logged, because the app writes it and Kompas cannot tell what it holds; the ids name the shortcut well enough. An entry of the wrong shape is skipped. The clash goes both ways. When Kompas binds first, `meta_display_grab_accelerator` refuses the app's grab, xdg-desktop-portal-gnome still answers the app with success, and the app's shortcut never fires. When the app binds first, adding Kompas's binding rebuilds the keystroke index, and `reload_combos` walks the binding table in hash order, so either of the two may end up with the keystroke.

Ground: the `addKeybinding` signature and `_filterKeybinding` are in `js/ui/windowManager.js` (tag 51.2), and the same file registers the shell's own keybindings with `IGNORE_AUTOREPEAT`. Mutter rejects a name that is already registered (`meta_prefs_add_keybinding`, `src/core/prefs.c`, Mutter 51.2), and `meta_display_grab_accelerator` and `index_binding` in `src/core/keybindings.c` (Mutter 51.2) decide who holds a shared keystroke; `GrabAccelerators` is in `js/ui/shellDBus.js` (tag 51.2). `Main.extensionManager` emits `extension-state-changed` from `_changeExtensionState` and has `getUuids()` and `lookup(uuid)` in `js/ui/extensionSystem.js` (tag 51.2); `ExtensionState.ACTIVE` is 1 in `js/misc/extensionUtils.js` (tag 51.2), and Kompas compares the number because `@girs/gnome-shell` 51.0.1 names the member `ENABLED`; `getSettings()` in `js/extensions/sharedInternals.js` (tag 51.2) chooses the schema source. No specification governs the default key, the clash log or the choice of `as` and `s` keys: our own design.

### 5.5 Opening and closing

The popup closes on Escape, on the shortcut pressed again, and on a click outside it. The popup's root is a reactive actor that covers the popup's monitor, and a button press on it outside the visible box closes the popup: Kompas compares the press coordinates with the box's transformed extents, so a press on the entry or the box padding keeps it open. Losing key focus to an actor outside the popup also closes it, with one exception: Kompas takes the focus back from the overview.

The shortcut works while the overview animates in or out, and the overview takes the key focus on the last frame of that animation: `ControlsManager._update` calls `grab_key_focus()` once the transition's progress is 1. Under the popup's grab that actor gets no keys, but closing on it would take the popup away a moment after it opened, with the letters typed into it. So when the focus moves to an actor inside `Main.layoutManager.overviewGroup`, the focus handler gives it to the entry again, in the same call, before the next input event. The grab keeps your pointer and keys out of the overview, so a focus that moves there under the popup is the shell's own doing. The handler runs once more for the entry and does nothing then, so the exception to section 4.4 cannot loop. Kompas reads `overviewGroup` and changes nothing in the overview. The shortcut cannot open the popup during the startup animation: `_filterKeybinding` blocks every keybinding while the action mode is `NONE`, which lasts until `startup-complete`.

While open, the popup holds a modal grab: `Main.pushModal(root, {actionMode: Shell.ActionMode.POPUP})`. The default action mode `NONE` would block every global keybinding, the toggle shortcut included. `pushModal` returns a `Clutter.Grab`, and Kompas passes it to `Main.popModal(grab)`. `popModal` throws on a grab that is already popped, and `pushModal` pops the grab itself when the actor is destroyed, so Kompas clears its grab field before it pops and pops only when the field is set. `pushModal` focuses the actor it gets, so the entry calls `grab_key_focus()` after the push. Open, close and the grab follow the rules in section 4.4.

Focus: closing without a result restores the previous key focus, which `popModal` and Mutter do after the grab ends. Kompas stores no window to refocus. When a result activates a window, that window gets the focus.

The entry has the shell's own context menu, added with `ShellEntry.addContextMenu(entry, {actionMode: Shell.ActionMode.POPUP})`, the helper the overview's search entry and the run dialog use. In 51.2 that menu holds Copy and Paste. A secondary click on the entry opens it, through a click gesture that the helper adds to the entry in the capture phase. The menu's actor sits in `Main.uiGroup`, outside the popup's root, and `PopupMenu.open()` raises it above its siblings, so it shows above the popup. The menu's `PopupMenuManager` takes a grab of its own with `Main.pushModal(menu.actor, {actionMode})`, which stacks above Kompas's grab and moves the key focus into the menu. Kompas's key focus handler counts a focus inside the open menu as the popup's own, so opening the menu does not close the popup. It also ignores a focus of null while the menu is open: with animations off, as under software rendering, `BoxPointer.close` hides the focused menu at once, before `PopupMenu.close` pops the menu's grab, and `popModal` then returns the focus to the entry. Escape, a click outside the menu or an item closes the menu: the manager pops its grab, and `popModal` returns the key focus to the entry and the action mode to the `POPUP` of Kompas's grab. The menu's grab passes `POPUP` too, so the toggle shortcut still works while the menu is open. `close()` disconnects the focus handler and then closes the menu without animation before it pops its own grab, so the menu's grab, the top one, goes first and no grab is left.

`addContextMenu` connects to the entry's `destroy` signal and destroys the menu there, which removes the menu from its manager and disconnects what the menu connected on the entry. Destroying the popup's root in `disable()` therefore removes the menu too. Kompas names the menu's actor `kompas-entry-menu`, so the leak check of section 13.2 would find it on the stage.

Ground: `ControlsManager._update` in `js/ui/overviewControls.js`, and `_filterKeybinding` in `js/ui/windowManager.js` (tag 51.2); `pushModal` and `popModal` in `js/ui/main.js` (tag 51.2); the full-monitor reactive actor of `js/ui/modalDialog.js`; Mutter restores the focus queued during a grab (`src/core/display.c`, Mutter 51.2). The menu: `addContextMenu` and `EntryMenu` in `js/ui/shellEntry.js`, `PopupMenu.open()`, `PopupMenu.close()` and `PopupMenuManager._onMenuOpenState` in `js/ui/popupMenu.js`, `BoxPointer.close` in `js/ui/boxpointer.js`, `_easeActor` in `js/ui/environment.js` and `AnimationsSettings` in `js/ui/main.js`, and the callers in `js/ui/searchController.js` and `js/ui/runDialog.js` (tag 51.2). No specification governs the closing behaviour or the focus inside the menu: our own design.

### 5.6 Keyboard and mouse

Up and Down move the selection. Enter runs the default action of the selected result, and Tab, the Menu key or Shift+F10 shows its actions (section 7.1). With no row selected (section 10.3), Enter and Tab do nothing and Down or Up selects the first row. Section 5.12 has the keys along the row of icons, and the list scrolls.

**Pages.** Page Up and Page Down, the keypad's too, move by what the list shows at once: to the farthest row that shows together with the selected one, and at least one line. Among icons they keep the column. From the first or last line they go to the first or last result, and stay there. They work in the results, the action list and the clipboard view, and with Shift, Ctrl, Alt or Super held they go to the entry (`pageSelection` in `src/lib/selection.ts`).

**Preferences.** Ctrl+, closes the popup and opens the preferences, as the Kompas Preferences command does. Ctrl+? opens them on the list of keys (section 10.10). The HIG lists both (<https://developer.gnome.org/hig/reference/keyboard.html>). Shift is free for them, because `?` needs it on many layouts and Kompas compares the key symbol.

**Other keys and the mouse.** A click on a result runs its default action, a secondary click shows its actions, and the scroll wheel scrolls the list. Moving the pointer over a result row or an action row selects it, so one row is highlighted and Enter runs the row you see; a hover does not scroll the list. A selection key or a hover also makes the row your choice, which late results keep (section 8.1). Only pointer motion selects: rows that come to lie under a still pointer, from a new query, a late card or the action list, leave the selection where the keyboard and section 8.1 put it. The list is reactive and reads `motion-event`. A still pointer can still send one: the headless harness's seat sends a motion 1 px from the pointer's place right after a click. So whenever the keyboard, a new list or the action list selects a row, Kompas notes the pointer's position, and a motion selects only once the pointer is more than 2 px from it (`HOVER_SLOP_PX`). The actions button (section 5.2) takes no key focus and a screen reader names it "Actions"; hidden, it is neither picked nor read. A click of either button on it, with Ctrl or without, shows the actions as a secondary click on the row does, and never runs the default action. The actions button is a child of the row's `St.Button`, and each has a `ClutterClickGesture`: the inner one gets the event first, and a gesture that recognizes cancels the other (`clutter-sprite.c` and `clutter-gesture.c`, Mutter 51.2). That does not cover a press whose button the selection hides: Mutter moves the grab to the row (`clutter_sprite_maybe_break_implicit_grab`), and the release then clicks the row. So a press on the actions button cancels the row's gesture at once with `fake_release()` (`st_button_fake_release`, `src/st/st-button.c`). Up and Down go through the rows of every card in the order of the list and pass the headings by, and a heading takes no selection: section 5.11 says what a click on one does. Actions are keyboard-first, and F9 opens the preview pane (section 5.9). F10 without Shift passes through to the shell.

The entry holds at most 4,096 characters, because each change to it is matched in the shell's main thread. A longer paste is cut. The view of a script that asks for text holds one character more (section 10.13). No specification governs the limit: our own design.

Ground: the HIG's standard navigation keys map "Open context menu for focused location" to Menu and Shift+F10 (<https://developer.gnome.org/hig/guidelines/keyboard.html>), and the action list is Kompas's context menu for a result. Kompas reads Shift from `Clutter.get_current_event()`, as it reads Ctrl (section 7.1). The hover follows the shell's popup menus, where the item under the pointer becomes the active one (`PopupBaseMenuItem` in `js/ui/popupMenu.js`, tag 51.2; owner decision 2026-12-20, issue #172), and only reactive actors receive an event on its way (`clutter_actor_collect_event_actors` in `clutter/clutter/clutter-actor.c`, Mutter 51.2). No specification governs the other keys, how far a page goes, the mouse or the 2 px slop: our own design.

**Ctrl+N and Ctrl+P** do what Down and Up do, in the results, the action list and the clipboard view (issue #314). Kompas takes them with Ctrl alone held, whatever Caps Lock says. They follow the letter your layout gives, `KEY_n` or `KEY_N`. On a layout without Latin letters, such as a Russian one, the keys that have N and P on a US layout count (the key codes 57 and 33). Mutter does the same for its own shortcuts. The popup sees one key rather than the whole layout, so those codes count when the key gives a letter or a mark of another script (`needs_secondary_layout` in `src/core/keybindings.c`, Mutter 51.2, asks whether the layout has `a` to `z`). The list of keys (section 9.3) and the README name both. Elsewhere Ctrl+N means New and Ctrl+P Print (<https://developer.gnome.org/hig/reference/keyboard.html>), and the popup has neither.

### 5.7 Empty state

The setting `empty-state` (section 9.1) controls what the popup shows before you type. It has three values: `recent` (the last 5 picks, section 8.4, the default), `nothing` (only the entry) and `favourites` (the apps pinned in the dash). A query that folds and trims to nothing (section 6.1) counts as no query. `EmptyStateList` (`src/empty-state-list.ts`) gives `CombinedSource` the ids to list, and the engine resolves each through the sources' `resolve(id)` (section 6.4). The engine still passes the empty query to every source, so a provider query for older terms is cancelled, and the apps and windows answer it with nothing. The listed results stand as search results do (section 5.10): apps and commands as icons, in the order of the list, and each other result in the card of its source. The icons wrap to more lines when one is too short (section 5.12). Kompas reads the setting each time the popup shows the empty state, so a change applies the next time it opens, with no signal to connect. A recent command shows with its present state and follows a change while the popup is open, because the engine resolves the listed ids again (section 6.4). An empty state that throws is logged as `empty state failed` and lists nothing (section 4.7).

The dash's apps are the `favorite-apps` key (type `as`) of the `org.gnome.shell` schema. Kompas reads that key with its own `Gio.Settings`, looks each id up with `Shell.AppSystem.lookup_app` and drops ids that return null, as the shell does. An id given twice shows once, as in the shell, which keys its favourites by app id. It also drops an app that `should_show()` hides, as the app search does (section 6.1) and as the shell does: its parental controls manager starts with that check. Kompas leaves out the parental controls filter that follows, because the manager is internal. Favourites show in dash order, all of them. Kompas does not import `js/ui/appFavorites.js`, which is internal.

Ground: `reload()` in `js/ui/appFavorites.js` (tag 51.2) reads `favorite-apps` from `global.settings`, the `org.gnome.shell` settings, drops ids that `lookup_app` returns null for or that `shouldShowApp()` refuses, and keys the rest by app id; `shouldShowApp()` in `js/misc/parentalControlsManager.js` (tag 51.2) returns false first when `should_show()` is false. No specification governs the three values or the empty query: our own design.

### 5.8 Translations

Kompas is in English. Every user-visible string goes through gettext with the `gettext-domain` key in `metadata.json`. Strings are marked in adapter modules only: the shell's `gettext`, `ngettext` and `pgettext` find the calling extension from the call stack and throw outside an extension, so the plain modules of section 3.3 return values and the adapters turn them into text. The extension imports the functions from `resource:///org/gnome/shell/extensions/extension.js`, and `prefs.js` from `resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js`. `make pot` extracts the template `po/kompas@sophiedkk.github.io.pot` from the TypeScript sources with xgettext, which reads TypeScript from gettext 0.24 on. A catalogue is `po/<language>.po`, and `make pack` passes `--podir`, so the extensions tool compiles each catalogue with `msgfmt` into `locale/<language>/LC_MESSAGES/` in the zip. The tool resolves `--podir` against the source folder (`dist/`), so the Makefile passes an absolute path. `scripts/checks/pot.fish` fails when the template differs from a fresh extraction, or when a catalogue does not compile or misses a message; CI runs it in the Fedora container, whose gettext reads TypeScript. A Dutch catalogue ships.

Ground: <https://gjs.guide/extensions/development/translations.html>, the `gettext` exports in `js/extensions/extension.js` and `js/extensions/sharedInternals.js`, and `extension_pack_add_locales` in `subprojects/extensions-tool/src/command-pack.c` (tag 51.2).

### 5.9 Preview pane

A pane beside the result list shows more about the selected result. It is closed each time the popup opens, so the popup stays small until you ask for the pane (owner decision 2026-12-24, issue #21).

**Keys and mouse.** F9 opens and closes the pane, the HIG's key for a side pane (<https://developer.gnome.org/hig/reference/keyboard.html>). It works on the results and in the action list. With Shift, Ctrl, Alt or Super held it does nothing; Caps Lock and Num Lock don't count. For the mouse, and to tell you the key, some results have the action Show Preview, or Hide Preview while the pane is open (section 7.4). The popup runs this action itself: it does not call `activate`, take the paste session (section 7.2), hide the overview or record a pick. It returns to the results from the idle callback the action list uses (section 7.1). The popup picks the label when it builds the action list, and F9 in the list rebuilds that row.

**What it shows.** The pane follows the selection. In the action list it shows the result whose actions are listed. When a late result changes the selection, the pane follows; when the selected result keeps its id, a file is not read again, because the engine wraps results anew on each search.

| Result | Pane |
| --- | --- |
| A `file:` result of the Files provider | The thumbnail, the first lines of a text file, or else the result's icon; the name; the type; the size, or a folder's number of items; when it last changed; the folder; for a folder the names of its first items |
| An app | The result's icon, its name and its description; the titles of its open windows |
| Any other result | The result's icon, its name and its description |
| The web search row | Nothing: the pane would repeat the row |
| No row selected | No pane, once no provider is searching |

Section 5.13 has how the pane gets thumbnails, text, folder contents and window titles. A window shows its app's icon, because a live window picture needs a clone of the window's actor, which is work of its own.

**Reading a file.** The icon and name show at once. After the selection rests for 100 ms, `Gio.File.query_info_async` reads `standard::fast-content-type` (from the name, so no file is opened), `standard::size`, `standard::type`, `time::modified` and the `thumbnail::` attributes in a worker thread. A new selection, closing the pane and closing the popup each cancel the read and the wait, and an answer for an earlier selection is dropped. A read that fails, such as for a file that is gone, keeps the icon and name, shows "File not available" in place of the details, and logs the GLib error domain and code only. On a network folder that hangs, the details stay empty. A result of another scheme, such as `sftp:`, is treated as any other result.

**The thumbnail.** Kompas uses `thumbnail::path` only while `thumbnail::is-valid` is true, since GLib also gives the path of an outdated one. `GdkPixbuf.Pixbuf.new_from_stream_at_scale_async` decodes it in a thread, within 18em by 13em, in its own proportions and never enlarged, and `St.ImageContent` shows it. The actor gets the decoded size. A broken image rejects the promise, which leaves the icon. `St.TextureCache` is not used: it reports no decode error, and it keeps a file monitor per image until the shell ends, against section 4.1.

**Nothing to show.** With no row selected, such as under "No results" or in an empty clipboard view, or with the web search row selected, the pane takes no room, so the popup is no taller than without it. While a provider is still searching, a pane that shows keeps its room, empty, so it does not flicker as you type. The box keeps the pane's width, so the entry stays put.

**Height.** A file and a copied image have 13em above the name, for a thumbnail or a text. Any other result shows an icon alone, in 7em. Section 5.3 limits both.

**Size.** The list and the pane share a horizontal box below the entry, so a right-to-left layout mirrors them. The pane is 20em wide with 1em between it and the list. The box and the entry grow by those 21em, so the list keeps its width. The box is never wider than 90% of the popup's monitor, padding included, with the pane open or closed. St has no percentage widths, so Kompas compares the wanted width in pixels with that limit when the popup opens, on F9 and on `monitors-changed`, and sets the smaller one. When the limit applies, with Large Text for example, the list gives way down to 14em, which has room for the start of a name. From there the pane gives way, down to 6em. The pane is at least as tall as its content. The name wraps to at most three lines, the folder is shortened in the middle, and high contrast applies to the pane as to the rows (section 5.2).

**Screen readers.** The pane takes no key focus. Its details are one label, and while the pane is open the selected row has a `DESCRIBED_BY` relation to it as well (section 5.2). The relation goes when the selection moves or the pane closes.

The type comes from `Gio.content_type_get_description`, the size from `GLib.format_size` and the time from `GLib.DateTime.format('%c')` after `to_local()`, because GIO gives UTC. All follow the locale. Section 6.5 says how names and missing dates show.

Ground: `get_thumbnail_attributes` in `gio/glocalfileinfo.c`, `g_file_real_query_info_async` in `gio/gfile.c` and `gio/gfileinfo.c` (GLib 2.90.2); `ensure_monitor_for_file` in `src/st/st-texture-cache.c` and the widths in `src/st/st-theme-node.c` (GNOME Shell 51.2); <https://docs.gtk.org/gdk-pixbuf/ctor.Pixbuf.new_from_stream_at_scale.html>. No specification governs what the pane shows, its sizes, the 100 ms or the action: our own design.

### 5.10 Cards

Results follow the layout of the overview's search (owner decision 2026-12-24, issue #274): a card per group with its heading on the side.

**The order.** The list holds these parts, from top to bottom, and leaves out an empty one:

1. The result found by its alias (section 10.10) when it is a quick link, a snippet or a script, or an answer (section 10.6), in a card without a heading.
2. The *row part*: apps and commands, as the row of icons of section 5.12, with no card behind it. It goes above part 1 when its first result was found by its alias, so an alias still wins over an answer.
3. The cards Quick Links, Snippets, Scripts (section 10.13) and Windows.
4. A card for each search provider, in the order of section 6.3.
5. The web search row (section 10.3), in a card headed Web.

**Positions.** The engine looks at no result's kind (section 6.4). Each source gives one of five positions: `row` with the match tier, for the row part; `card` with the card's id and heading; `first`; `offered`; and `last`. The rows that `!` and `;` list go in the Quick Links and Snippets cards. Each source cuts its own card.

**A card.** A card is a horizontal box: the heading, 10.5em wide and at the top, and 0.35em beside it the group's rows. The heading pads its start by 0.75em, as a row does, so its icon lines up with the row icons of a card without a heading and with the search icon. The heading has the app's icon at 1.65em and its name on up to two lines. The Quick Links, Snippets, Windows and Web cards have a symbolic icon of their own. The background is a translucent neutral grey of Kompas's own, without a text colour, so it shows on the popup in the dark, light and high contrast styles; high contrast adds a border. The light style has half the grey, so a selected row stands out more from its card. The shell's class `search-section-content` does not fit: its colours are those of the overview, dark in every style and nearly equal to the popup's own dark background (`_colors.scss`, tag 51.2).

**A row.** A row in a card is one line of 2.6em: the icon at 1.65em, the name, the description, any badge and the actions button. The description has the size of the name and 70% opacity (section 5.2), and is cut off before the name is; a name is cut off once it fills the row alone. The action list (section 7.1) keeps its own rows of two lines and takes the place of all parts.

**An answer** keeps its large text and its line for what you typed (section 10.6), so its row is 3.75em high.

**The clipboard view** (section 10.12) is one card without a heading, because the entry's hint names the view. The time since the copy is the description, and a thumbnail gets the 1.65em of an icon.

**Ranking.** The history promotes within the row part and within each card (section 8.1), so a picked window or quick link rises inside its card and never above the apps. Quick Links, Snippets and Windows show at most 5 results each, as a provider does, while `!` and `;` list all. A source cuts before the history promotes, so a picked result beyond those 5 does not rise into the card.

**Windows** have a card of their own. Enter on a running app switches to one window of that app: one on the active workspace before others, then the one you used last (`shell_app_compare_windows`, `src/shell-app.c`). A window found by its title is in the Windows card, and is selected at the start when nothing stands above it.

**Size.** The default of `popup-width` is 48em, to make room for the headings. `list-rows` counts units of 3.75em, and the preferences call it the height of the list (section 5.3 limits it). The *list width* below is the box's width after the limit of 90% of the monitor, without the padding and the pane (section 5.9). It is computed from the settings, never read from an allocation, when the popup opens, on F9 and on `monitors-changed`, and it decides how many icons fit a line (section 5.12). Below 35em of list width a card is a vertical box: the heading is one small bold line with the name and the count, above rows that take the whole width. Its accessible name stays (section 5.15).

**The Web card** holds the web search row under the heading "Web", with `web-browser-symbolic`. No app stands behind it, so the heading is no button and has no arrow or count. The row thus starts where the results of the other cards do, also while no other card is listed (owner decision 2027-01-01, issue #299).

**Late results.** A card is added, changed or removed in place, and a row whose result object did not change keeps its actor (section 6.4). The rules of section 8.1 for the selection and the scroll position hold. When you select the first row of a card, its card's top edge scrolls into view, and an icon in the first line scrolls to the top. A late result, a new width from F9 or `monitors-changed`, and any other selection scroll just enough to show the selected row. Positions are measured against the list, because a row's allocation is relative to its card, after the list is laid out, because a row that keeps its place in a card does not say that its card moved.

**Screen readers.** The heading keeps the role `Atk.Role.HEADING` (section 5.2). A row's name and description keep their relations. Section 5.15 names the card.

Ground: `ListSearchResults`, `ListSearchResult` and `ProviderInfo` in `js/ui/search.js` and `_search-results.scss` (tag 51.2). No specification governs the order of the cards, the sizes, the limits or the narrow heading: our own design.

### 5.11 Headings that open the app

A click on a provider's heading opens its app with the same search, as in the overview (owner decision 2026-12-24, issue #276).

**The call.** Kompas calls `LaunchSearch(terms, timestamp)` on the provider with the terms the card's results answer, and `global.get_current_time()`. It uses the call flags of section 6.3, closes the popup and hides the overview, as an action does (section 7.1). Kompas uses version 2 providers only, and each has this method. Nothing is recorded in the pick history, because no result was picked.

The call keeps D-Bus's default timeout in place of the 5 seconds of section 6.3, because the app may still have to start. It has a cancellable that ends on `disable()`, since the one of the query ends as the popup closes. A failure logs the provider's desktop id, the method and the D-Bus error name, never the terms, and shows the OSD "Could not open" with the app's name. After a timeout only the log line follows, as the window can still appear.

**Files.** The Files card can hold results of the file index (section 6.5). The heading then still calls the Files provider, which searches in its own way, so its window can list other files than the card. Nautilus opens a new window with the terms filled in and ignores the timestamp (`handle_launch_search`), so Mutter's rules for new windows decide whether it gets the focus.

**The keyboard.** A heading takes no selection, so the arrow keys keep to the results. The actions of each result in the card end with Search in and the app's name, `launch-search`, which does the same and is not recorded. So every provider result has more than one action and shows the actions button (section 5.2).

**The count.** Under the name, the heading shows how many results the app has beyond the ones listed: "12 more". It is the length of the provider's result set minus the ids it asked the metas of, as in `setMoreCount`. The file index returns no total, so Kompas asks it for one row more than it lists, and shows "More" when that row exists. `Answer` (section 6.4) carries the terms and the count per card. The heading is updated apart from the rows, because the count can change while every row stays the same, and a click reads the terms it holds then.

**Look.** The heading is an `St.Button` without key focus. It ends in a `go-next-symbolic` arrow, which tells it from a plain heading without a pointer. St picks an icon's right-to-left form for the default text direction alone (`st_texture_cache_load_gicon`, `src/st/st-texture-cache.c`), and that form points left. Its hover colour is Kompas's own, for the reason section 5.10 gives for the card. The headings of Windows, Quick Links and Snippets have no app behind them: they are plain boxes, and a click on them does nothing. A secondary click on any heading does nothing.

Ground: `LaunchSearch` in `data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml`; `launchSearch` in `js/ui/remoteSearch.js`; the `clicked` handler and `setMoreCount` in `js/ui/search.js` (tag 51.2); `handle_launch_search` in `src/nautilus-shell-search-provider.c` (Nautilus tag 51.2). No specification governs the action, "More" or the OSD: our own design.

### 5.12 Icon row

Apps and commands stand in one centred row of icons above the cards (owner decision 2026-12-24, issue #277). The overview does the same with apps and the system actions (`AppSearchProvider`, `js/ui/appDisplay.js`, tag 51.2).

**What it holds.** The results with the position `row`, apps before commands on a tie, promoted by the pick history and then cut to one row. A row holds as many 7.75em tiles as fit the list width of section 5.10, at least 1 and 6 at most, as `maxResults` in the overview. The width decides the number, so no setting does. An app or a command found by its alias (section 10.10) comes first and counts as one of them. When F9 or another monitor makes the row shorter and the selected icon drops out, the last icon is selected.

**A tile.** The icon at 4.5em, the name below it on up to three lines with the match in bold, and below that the badge, when there is one: On or Off for a command, or the alias. Tiles without a badge keep no room for one, unless another tile in the row has one. A long alias is cut off. The description does not show; the preview pane (section 5.9) has it. Six tiles fit the default 48em beside the scroll bar. The tiles shrink below 7.75em when the line is narrower than they are.

**Selection.** The selection follows the order of section 5.10, so the first icon is selected at the start, unless an answer stands above it. A late result changes that only as section 8.1 allows.

**Keys.** The text cursor stays in the entry, so you can always type on.

| Key | On an icon | On a result in a card |
| --- | --- | --- |
| Right | The next icon, while the text cursor is at the end of the text | Moves the text cursor |
| Left | The previous icon, while the text cursor is at the end; on the first icon it moves the text cursor | Moves the text cursor |
| Down | The first result below the icons; nothing without one | The next result |
| Up | The result above the icons, if any | The previous result; from the first one below the icons, the icon you left, else the first icon |

Right and Left swap in a right-to-left layout. With text selected, or with Shift, Ctrl, Alt or Super held, both always go to the entry. "At the end" is a `cursor_position` of -1 or of the text's length. The overview has the same rule for its first step to the right (`_onKeyPress` in `js/ui/searchController.js`, tag 51.2). The keypad's arrow keys count as well. The icon you left is kept by its result id until the query changes; when it is no longer listed, or you came to the card with the mouse, Up goes to the first icon. The rules are a pure function in `src/lib/`, tested without a shell.

**Mouse.** A click, a secondary click, Ctrl and the hover work as on a row (section 5.6). The selected tile shows the actions button (section 5.2), 1.6em, in its top corner at the end side, which the 4.5em icon leaves free, so it takes no room. The tile's `St.Button` has one child with a `Clutter.BinLayout`, which holds the column and the button's slot, so the button stays a descendant of the tile and the click rules of section 5.6 hold.

**Empty state** (section 5.7). `recent` shows its apps and commands as icons and the rest in their cards, each in the order of the recent list. `favourites` shows every pinned app. Both wrap to more rows of icons when one is too short. Down and Up then move to the icon below or above in the same column, or the last one of a shorter row.

**Screen readers.** A tile sets `label_actor` to its name and a `DESCRIBED_BY` relation to its badge. The description a row would show is the description of the tile's accessible object, because a hidden label loses the state `ATK_STATE_VISIBLE` (`clutter-actor.c`, Mutter 51.2). The manual test round checks that Orca reads both.

Ground: `GridSearchResults` and `GridSearchResult` in `js/ui/search.js` and `AppSearchProvider` in `js/ui/appDisplay.js` (tag 51.2). No specification governs the keys, the size of a tile, the badge, the corner button or the wrapping: our own design.

### 5.13 What the preview pane reads

The pane of section 5.9 shows a file's content, so it tells more than the row (owner decision 2026-12-25, after the v0.6.0 test round). Everything here starts after the details of section 5.9 are read, uses the same cancellable, and is dropped with it. A thumbnailer run is the exception, as it can serve a later selection of its file. Text, names and titles never reach the log.

**Making a thumbnail.** GNOME makes a thumbnail when Files shows a folder, so most files have none. When `thumbnail::is-valid` is not true, Kompas asks `GnomeDesktop.DesktopThumbnailFactory`, as Files does (`src/nautilus-thumbnails.c`, Nautilus 51.2). `can_thumbnail` answers whether the system has a thumbnailer for the type, respects the settings that turn thumbnailers off, and refuses a file that failed before. `generate_thumbnail_async` runs the thumbnailer in a worker thread and in a Bubblewrap sandbox without network (`gnome-desktop-thumbnail-script.c`, gnome-desktop 51.0), so the shell process decodes no unknown file itself. The type comes from the name (`standard::fast-content-type`). A PDF shows a page only where a PDF thumbnailer is installed.

The pane shows the returned image, scaled as in section 5.9. `save_thumbnail_async` then stores it in the shared cache, so Files and the next preview use it. A failure is stored with `create_failed_thumbnail_async`, as Files does, so it is not tried again until the file changes; a cancelled one is not a failure. The size is `LARGE` (256 pixels), or `XLARGE` when the shell's scale factor is above 1. Kompas makes a new factory when the wanted size changes, and a run keeps the factory it started with.

A file changed less than 3 seconds ago may still be being written. Kompas shows its thumbnail, but neither saves it nor records a failure, which would otherwise carry the final time and count as current. Nautilus waits the same 3 seconds before it makes a thumbnail (`THUMBNAIL_CREATION_DELAY_SECS`). A time in the future counts as old, so a wrong clock does not stop saving.

A thumbnailer has no time limit and a cancellable does not stop one that runs: the thread waits for it (`g_spawn_sync` in the same file). So at most two run at once. A further one waits for a free place, and the wait ends without a start when the selection moves on. The limit of two is our own design: one thumbnailer that hangs does not stop the others. A file asked for again, with the same URI and modification time, joins its run or its wait and takes no second place, so one slow file cannot hold both. A run nobody asks for any more at its end is dropped. After `disable()` a running thumbnailer can still end in its thread, and its answer is dropped: nothing is shown or saved.

The factory reads the thumbnailer files when it is made and watches their folders, so Kompas makes it at the first file that needs it and lets go of it on `disable()`.

**Text.** A regular file whose type is `text/plain` or a subtype of it (`g_content_type_is_a`) shows its first lines in place of the icon, in a monospace font, left-aligned as text of its own direction. A thumbnail wins over text. Kompas reads the first 4 KiB with `read_bytes_async`, decodes them as UTF-8, drops a character cut off at the end, and shows the whole lines that fit in the picture's room, at most 16, each cut off at the pane's edge. A file with a NUL byte, with text that is not UTF-8, or without any visible character keeps its icon. The limits are our own design.

**A folder.** `enumerate_children_async` and `next_files_async` read at most 1,000 entries, with `standard::display-name`, `standard::is-hidden` and `standard::type`. Hidden entries don't count. The number of items takes the place of the size, as "More than 1,000 items" when the read stopped early. Below the details come the names of the first eight, folders first and then in the order of the user's language.

**An app's windows.** Below the description come the number of open windows and the titles of the first eight, the most recently used first. The windows are the ones section 6.2 lists for that app, on every workspace. They are read when the pane shows the app, and don't change while it stays selected. An app without windows shows nothing here.

**Screen readers.** The names and titles are one more label, and the selected row has the `DESCRIBED_BY` relation to it too (section 5.9). A text file's lines are left out, because Orca would read them on every step through the list.

**Failure.** A failed read of any of these keeps what the pane shows already and logs the GLib error domain and code only.

### 5.14 Composing text

An input method shows the word you compose in the entry before the entry holds it. While `clutter_text.has_preedit()` is true, the popup passes every key on, so the input method gets it (issue #262). The popup reads its keys in the capture phase, ahead of the entry's own controller, which filters them through the input method (`clutter_key_controller_handle_event` in `clutter-key-controller.c`, Mutter 51.2). A key the input method does not want comes back with `FLAG_INPUT_METHOD` (`clutter_input_method_notify_key_event`), and the popup acts on that one. The overview asks `has_preedit()` too (`js/ui/searchController.js`, tag 51.2). Two cases stay uncovered: an input method with a candidate window and no text in the entry, and a key pressed before the input method has answered the one before it. In both, the popup acts on its own keys.

Closing the popup while you compose needs one step more. As the entry loses the focus, its reset of the word grabs the focus back (`clutter_text_input_focus_set_preedit_text` in `clutter-text.c`, Mutter 51.2). That leaves the text marked as focused, so the next opening cannot focus it and typing does nothing. `close()` therefore focuses the text once more and then moves the focus back. The overview taking the focus (section 5.5) does the same to a word, so Kompas takes the focus back with `global.stage.set_key_focus` on the text, which ignores the mark.

Ground: Mutter 51.2 and GNOME Shell 51.2 as cited above. No specification governs what the popup does with the keys: our own design.

### 5.15 Screen readers

Orca reads the popup through ATK. What follows adds to the names of section 5.2.

**The popup** is named "Kompas" and keeps the role of a panel. Orca's script for GNOME Shell speaks every label that changes inside a dialog (`scripts/apps/gnome-shell/script.py`, Orca 51.2), and the list changes as you type.

**Announcements.** The status line (section 8.1) is read when it appears or its text changes, and not again for the same text on the next key press. It is hidden while a new query's providers are searched, which does not count as a change. The hint of a view (sections 10.12 and 10.13) is read when the view opens. The box emits Atk's `notification` signal with `Atk.Live.POLITE`, which the bridge sends as `object:announcement` (`atk-adaptor/event.c`, at-spi2-core 2.62.2) and Orca reads out (`_on_announcement` in `scripts/default.py`). A hint and a status line that are due together go in one announcement, because Orca drops an event of the same kind that follows within a tenth of a second (`event_manager.py`). Nothing is said before the entry has the key focus, so reading the focus does not cut it off. The text is never logged: a hint is a script's.

**Cards.** A card with a heading has the role `Atk.Role.GROUPING` and the heading's name, so Orca says it when the selection enters the card (`speech_generator.py`). It passes over a grouping without a name. The heading's accessible name adds the count of what the card leaves out, such as "Snippets, 3 more", because the labels inside a heading are not read for it.

Orca's behaviour was read in its source. What you hear needs a person with Orca to confirm. No specification governs the names or when Kompas announces: our own design.

## 6. Query engine and result sources

### 6.1 Apps

App results come from `Shell.AppSystem` and the apps' `Gio.AppInfo`, which for a desktop file is a `GioUnix.DesktopAppInfo` (the keywords and the generic name come from there). `get_installed()` returns every app without filtering, so the adapter keeps an app only when `appInfo.should_show()` is true. For a desktop file that excludes `NoDisplay=true` and applies `OnlyShowIn` and `NotShowIn` against `XDG_CURRENT_DESKTOP`. A `Hidden=true` file counts as deleted, and `g_app_info_get_all()` omits it. Parental controls are not applied.

Typed text matches the app name, the keywords, the generic name and the program name. The generic name is the desktop file's `GenericName`, such as "Web Browser", from `get_generic_name()`, so "browser" finds a browser that lists no such keyword; an app without one matches on its other fields. The program name comes from the `Exec` command line (`get_commandline()`), split into arguments with the quoting rules of the Desktop Entry Specification, section 7. It is the basename of the first argument, with two wrappers looked through: `env` (its options, with the values of `-u` and `-C`, and its `NAME=value` assignments are skipped; `env -S` gives no program name) and `flatpak run`, where the program is the value of `--command=`. A Flatpak app without `--command=` and a shell (`sh`, `bash`, `dash`, `zsh`, `fish`) have no program name, because `flatpak` or `sh` would match every such app. `get_executable()` is not used: for a Flatpak app it returns `flatpak`, and GIO describes it as meant for debugging or labelling. Matching and ordering are plain TypeScript with no GNOME imports, and they get the filtered list from the adapter.

Ranking: names, keywords, generic names, program names and the query are lowercased and stripped of accents (Unicode NFD without combining marks), and the query is trimmed. An empty query returns nothing. An app that holds the whole query ranks by its best match, from first to last: the name starts with the query, a word of the name starts with it, the name contains it, a keyword contains it, the generic name contains it, the program name contains it. The generic name ranks right after the keywords as in GLib's own app search, where `desktop_key_match_category` gives `Keywords` 3 and `GenericName` 4.

Word by word: Kompas splits a query at white space, and a repeated word counts once. An app that does not hold the whole query of two or more typed words matches when it holds every word, in any order. Such an app ranks after every whole match, from first to last: each word starts a word of the name; the name contains each word; each word is in the name, a keyword, the generic name or the program name, and different words may be in different ones. `rankNamed` and the commands follow the same rule with the fields they have, so a word match of an app and one of a command share a rank (section 8.1). A query of one word matches only as a whole. In a name without the whole query, each word that the name holds is bold at its best place, and ranges that overlap or touch are one. A search provider's terms are marked only as one whole text, because the provider matches its own way.

The overview's app search, `g_desktop_app_info_search`, differs. It always matches word by word. It also splits at punctuation, and it matches a word of the field's ASCII transliteration. Each typed word must be a prefix or another part of a word in `Name`, `Exec`, `Keywords`, `GenericName` or `X-GNOME-FullName`, and it ranks an app by its weakest word: prefix before other part, then the key, then the position. Kompas puts a whole match first, splits at white space only, does not read `X-GNOME-FullName` and sorts a rank by use and then by name.

Apps of the same rank sort by use (section 6.6), then by folded name and id, so the order is deterministic. The row of icons shows the first of them (section 5.12). The adapter activates an app with `Shell.App.activate()`, which launches a stopped app and raises the newest window of a running one, and it rebuilds its list on the `installed-changed` signal of `Shell.AppSystem`.

Ground: `src/shell-app-system.c` (GNOME Shell 51.2) for `get_installed()`, `lookup_app` and `installed-changed`, and `src/shell-app.c` for `shell_app_activate`; `g_desktop_app_info_should_show`, `g_desktop_app_info_get_generic_name`, `desktop_key_match_category`, `desktop_file_dir_unindexed_search`, `merge_token_results` and `g_desktop_app_info_search` in `gio/gdesktopappinfo.c` (GLib tag 2.90.2), and <https://docs.gtk.org/glib/func.str_tokenize_and_fold.html>; the keys `Name`, `GenericName`, `Keywords`, `NoDisplay`, `Hidden`, `OnlyShowIn` and `NotShowIn` in the Desktop Entry Specification, section 6, and <https://docs.gtk.org/gio/type_func.AppInfo.get_all.html> for `Hidden`, and the field codes in section 7. `--command` in flatpak-run(1) (Flatpak 1.18.6); the options of env(1) (GNU coreutils 9.11); <https://docs.gtk.org/gio/method.AppInfo.get_executable.html> for `get_executable()`. No specification governs the wrapper rules, the matching rules, the ranking apart from the place of the generic name, or skipping parental controls: our own design.

### 6.2 Windows

Open windows are results, so part of a window title, or the name of the app that owns the window, switches to that window. Matching windows stand in the Windows card (section 5.10). Matching on the app matters for windows whose title names no app, such as a terminal whose title is its prompt. For the same reason the description of a window row is the app's name, where COSMIC's launcher shows the app's comment (section 5.2). Activating a window on another workspace moves to that workspace.

The adapter lists windows with `global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null)` on each search, so it connects no signal. That call returns the windows of every workspace in most-recently-used order, with minimized windows after the others. As the window switcher does, the adapter replaces an attached dialog with its parent, drops windows with `skip_taskbar` set and drops duplicates. It also drops a window without a title. `Shell.WindowTracker.get_default().get_window_app(window)` gives the owning app, or null for a window the tracker does not know. A window-backed app (one without a desktop file) counts as no app, because its id never appears among the app results, and its name is only the window's `WM_CLASS`. For any other app, `app.get_app_info()` gives the app's `GioUnix.DesktopAppInfo`, which supplies the app name (`get_name()`), keywords (`get_keywords()`) and generic name (`get_generic_name()`) used for matching. The result shows the window title, the app name as its description (section 5.2) and the app's icon. The card lists at most 5 windows.

A window result has the id `window:` followed by `window.get_id()`. That id ends in digits and a desktop id ends in `.desktop`, so the two kinds never collide.

Typed text matches the window title, the owning app's name, that app's keywords and its generic name, all folded and trimmed as in section 6.1. A window without an app matches on its title only. An empty query returns nothing. A window ranks by its best match, from first to last: the title starts with the query, a word of the title starts with it, the title contains it, the app name contains it, an app keyword contains it, the app's generic name contains it (after the keywords, as for apps in section 6.1). A title match comes first so that part of a title still picks out one window among the windows of an app. A window that does not hold the whole query matches word by word as an app does (section 6.1), and ranks after those: each word starts a word of the title; the title contains each word; each word is in the title, the app name, a keyword or the generic name. Windows of the same rank keep their most-recently-used order, then sort by id.

To activate, Kompas looks the window up again by its id, because it may have closed since the search; a window that is gone is skipped. It then calls `workspace.activate_with_focus(window, time)` when the window is on another workspace and `window.activate(time)` otherwise, with `global.get_current_time()`. `window.activate()` alone switches workspaces only for a non-zero time; for time 0 Mutter marks a window on another workspace as demanding attention and stops there. The explicit call switches for any time. Kompas calls these Meta methods itself; `Main.activateWindow` does the same but also hides the overview. Close is `window.delete(time)`.

Ground: `activateWindow` in `js/ui/main.js` and `getWindows` in `js/ui/altTab.js` (tag 51.2); `meta_display_get_tab_list` in `src/core/display.c` (Mutter 51.2) for the order and the null workspace; `meta_window_activate_full`, `meta_window_get_title` and `meta_window_get_workspace` in `src/core/window.c` (Mutter 51.2), the last two of which can return NULL; `shell_window_tracker_get_window_app` in `src/shell-window-tracker.c`, and in `src/shell-app.c` (tag 51.2) the `window:` ids of window-backed apps, `shell_app_get_name` (the `WM_CLASS` for a window-backed app) and `shell_app_get_app_info` (NULL only for a window-backed app); the keys `Name` and `Keywords` in the Desktop Entry Specification, section 6. No specification governs matching on the app, the ranking rule or the result id: our own design.

### 6.3 Search providers

Kompas has its own D-Bus client for `org.gnome.Shell.SearchProvider2`. It does not import GNOME Shell's `js/ui/remoteSearch.js`, because internal modules can change between releases without notice.

The client works in four steps:

1. **Discover:** read every file in the `gnome-shell/search-providers` folder of each directory that `GLib.get_system_data_dirs()` returns, and keep the files that have the group `Shell Search Provider`. The user data directory is not scanned, so a provider installed under `~/.local/share` is not found, as in the shell. The group has the keys `DesktopId`, `BusName`, `ObjectPath`, and optionally `Version` (default 1), `AutoStart` and `DefaultDisabled`. Kompas skips a provider when `GioUnix.DesktopAppInfo.new(DesktopId)` returns null or its `should_show()` is false, and skips a second provider with an `ObjectPath` already seen, so the first data directory wins. A provider with the desktop id of Files and a bus name other than `org.gnome.Nautilus` is skipped too, because the Files provider gets the paths of the file index (section 6.5). It uses version 2 providers only; every provider installed on a stock Fedora 45 GNOME declares `Version=2`, so none is lost. Files are read in name order within a folder. Kompas holds no proxy: each call goes through `Gio.DBus.session.call`, the shell's own session connection. A provider with `AutoStart=false` is called with `Gio.DBusCallFlags.NO_AUTO_START`, as the shell's `DO_NOT_AUTO_START` proxy flag does, and the bus's `NameHasNoOwner` or `ServiceUnknown` answer for such a provider that is not running is dropped without a log line; any other provider starts on the first call. Providers are discovered on the first search after the popup opens and kept until it closes, so a settings change applies from the next open.
2. **Filter and order:** honour the `org.gnome.desktop.search-providers` settings. `disable-external` turns all external providers off. A provider is on unless its desktop id is in `disabled`, and a provider with `DefaultDisabled=true` is on only when its desktop id is in `enabled`. Providers listed in `sort-order` come first, in that order, and the rest follow, sorted by app name with `GLib.utf8_collate`.
3. **Query:** call `GetInitialResultSet` for the first query and `GetSubsearchResultSet` when the new terms refine the previous ones: the terms joined with spaces start with the previous terms joined the same way, and the provider returned results for those. Then call `GetResultMetas` for the ids to show: at most 5 per provider, the overview's `MAX_LIST_SEARCH_RESULTS_ROWS`. An id that starts with `special:` is shown and activated like any other; the shell keeps such ids outside its cut, and Kompas keeps them within the 5, after the regular ids. A meta without the required `id` or `name` is dropped. The provider's app name (`get_name()` of its `GioUnix.DesktopAppInfo`, the name `ProviderInfo` in `js/ui/search.js` shows) heads its card (section 5.10). The result shows the meta's `name`, its `description` (section 5.2), and the icon from `icon` (a serialized `GIcon`), `gicon` (a `GIcon` string) or the deprecated `icon-data` (raw pixels as `(iiibiiay)`), in that order, as `createIcon` in `js/ui/remoteSearch.js` (tag 51.2) reads them, or else the provider's app icon. Kompas reads `icon-data` because GNOME Characters sends each character only that way (`src/searchProvider.js`, gnome-characters tag 51.0). It turns the pixels into an icon with `Shell.util_create_pixbuf_from_data`, after `iconDataFits` in `src/lib/providers.ts` checks the same sizes that function checks (`src/shell-util.c`, tag 51.2), so malformed data shows the app icon without a critical warning. The result id is `provider:`, the provider's desktop id, `:` and the provider's own id, so it never equals an app or window id.
4. **Activate:** call `ActivateResult(identifier, terms, timestamp)` for the chosen result, with `global.get_current_time()`, then copy the meta's `clipboardText`, if any, to the clipboard as the shell does. Section 5.11 calls `LaunchSearch`, which opens the provider's app on the terms. Ctrl changes nothing on a provider result.

A slow provider does not block the others. Kompas shows the results that have arrived and adds the rest as they come in (section 8.1). A cancelled call is dropped without a log line. A failed call logs the provider's desktop id, the method and the D-Bus error name or the GLib domain and code, never the error message, which a provider may build from the typed terms.

Kompas calls providers 150 ms after the last keystroke, and a new query cancels the calls of the previous one through a `Gio.Cancellable`. The shell also waits 150 ms, but it does not restart the wait on each keystroke; restarting it is our own design, so a fast typist sends one query. The delay is a GLib source, released on close and on `disable()` (section 4.2). Each call has a 5 second timeout. The shell sets no call timeout, so it waits the GDBus default of about 25 seconds; Kompas gives up sooner so a hung provider does not keep a call open long after the popup closed.

Ground: the interface and its five methods (`GetInitialResultSet`, `GetSubsearchResultSet`, `GetResultMetas`, `ActivateResult` and `LaunchSearch`) are defined in `data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml` (tag 51.2). The file keys, the desktop-file check, the duplicate rule, the proxy flags, the settings keys and the sort rule are in `js/ui/remoteSearch.js` (tag 51.2), which Kompas reads as a reference and does not import. The directory scan matches `collectFromDatadirs('search-providers', false)` in that file and `js/misc/fileUtils.js`. The key-file reading follows `g_key_file_parse_line` and `g_key_file_parse_value_as_boolean` in `glib/gkeyfile.c` (GLib tag 2.90.2). `createIcon`, `filterResults` and the `special:` ids are in `js/ui/remoteSearch.js`, and `MAX_LIST_SEARCH_RESULTS_ROWS` and `SearchResult.activate` (clipboard text) in `js/ui/search.js` (tag 51.2). The bus errors are in the D-Bus specification, section "Message Bus Messages". The subsearch test, the 150 ms delay and the cancellation are in `js/ui/search.js` (tag 51.2); the default timeout is <https://docs.gtk.org/gio/property.DBusProxy.g-default-timeout.html>. Using version 2 providers only is our own design, and so are the non-blocking merge, the restarted delay, the place of `special:` ids and the result id.

### 6.4 The source interface

Apps, windows, search providers, commands and the web search are sources, and each implements one interface, so a new source adds a module and one entry in the list that `extension.ts` hands to `CombinedSource`, the engine. The engine names no concrete source.

- **`name`:** a fixed label for the log when a call throws (section 4.7).
- **`open(changed)`:** the popup opened. The source connects the signals it follows while the popup is open, on a tracker of its own (section 4.3), and keeps `changed`. It runs before the first search of that opening.
- **`search(query)`:** starts a search and drops the one before it.
- **`answer()`:** returns what the source knows now for the last query, and whether it still waits for more. It starts no work.
- **`near()`:** the results one typing mistake away from the last query (section 6.7). Only apps and commands have it.
- **`resolve(id)`:** returns the result with that id, or null, for the empty state (section 5.7). Providers (section 8.4) and the web search always return null.
- **`close()`:** the popup closed. The source disconnects the signals of `open` and drops pending work.

A source calls `changed()` when its answer changed: a provider answered, or a command's state switched. The engine then asks that source only, keeps the last answer of every other source, merges again and passes the full list to the popup, which updates it as section 8.1 says for a late group. So a late provider cannot reorder the apps, though a late answer moves them down one row (section 10.6). While the empty state shows, the engine resolves the ids it already lists again instead, so a recent command shows its new state.

These rules hold for every source, and the engine enforces the ones about calls:

- Each opening gets its own `changed`. One from an earlier opening, after `close()` or before the first search does nothing. One that runs inside `open()` or `search()` is not passed on, because the engine reads `answer()` right after.
- Closing can happen at any step of opening (section 4.4). The engine marks itself closed before it closes the sources, and checks that mark before it opens each next source. `close()` is safe to call twice and without an `open`.
- Every call runs through `contained` (section 4.7), so a source that throws adds nothing and keeps no other source from opening, answering or closing.
- A source returns the same object for a result that did not change, and the engine wraps each object once to record picks. The popup compares rows by identity (section 8.1), so an unchanged row keeps its actor and a click under way.

Each result says where it goes, its position, so the engine does not look at its kind. `resolve` returns the result with its position too.

- **`row`:** apps and commands, with the match tier of section 6.1. They stand together in the row part, by tier.
- **`card`:** windows, quick links, snippets, provider results and the items of the clipboard view, with the card's id and heading. The cards follow the order of their first result's source, and the rows that `!` and `;` list go in the same cards.
- **`first`:** the answer (section 10.6), or a typed address or path (section 10.16), in a card without a heading above the other parts, outside the cut of the row part, never promoted, and counted as a result.
- **`offered`:** a typed host (section 10.16), in the card headed Web above the web search, never promoted, and counted as a result. Kompas selects it when nothing stands above it, unless the source says that it waits for Down.
- **`last`:** the web search row (section 10.3), in the card headed Web, never promoted, and neither selected by Kompas nor counted as a result. The engine tells the popup how many leading items are results (`matched`).

A result found by its alias (section 10.10) leads the part it would stand in, or the first part for a result of a card. `src/lib/merge.ts` arranges the parts without GNOME imports, and `SearchResults` carries them beside the flat list of items, in the order of the screen.

Which picks are recorded stays a rule per action (section 7.1). Destroying a source is not part of the interface: whoever creates a source registers its `destroy()` as an undo step (section 4.2).

Ground: no specification governs this interface: our own design.

### 6.5 File index

Kompas finds files by name in GNOME's file index, LocalSearch, and asks the Files app only when the index can't answer (owner decision 2026-12-24, issue #259). The Files app can take seconds.

**Place.** The index is not a source of its own. `ProviderSource` asks it in place of `org.gnome.Nautilus.desktop`, so the card keeps the provider's heading, its place in the provider order, its on and off setting (section 6.3), its actions (section 7.1) and its result ids, which are URIs in both cases. With the Files provider off or not installed, Kompas does not ask the index. Open still calls the provider's `ActivateResult`, which takes any URI and has its own fallback. The delay and the 5 rows are those of section 6.3.

**Connection.** `src/sources/file-index.ts` uses the `Tsparql` 3.0 library. A static import of a library that is not installed would stop the whole extension from loading, so the module is loaded with `import()` inside a `try`. `SparqlConnection.bus_new_async` connects to `org.freedesktop.LocalSearch3` on the first file search and starts the service when needed. Searches share one pending connection, which a new query does not cancel. Kompas keeps the connection until `disable()`, which cancels a pending one and closes an open one. The code checks for `disable()` after the `import()` and after the connection. A failed connection is dropped, so a later opening tries again.

`bus_new_async` ends with a short synchronous read of the namespace list on the main thread (`query_namespaces_cb` in `bus/tracker-bus.c`), so a service that hangs right there would hang the shell. The service has answered two calls by then, and Kompas connects once per `enable()`, so this is accepted. Every other call is asynchronous: `execute_async`, then `next_async` per row, then `close()` on the cursor on every path.

**Query.** One statement per number of words, kept for the next search:

- It reads `nie:url`, `nfo:fileName`, `nfo:fileLastModified` and whether the entry's `nie:interpretedAs` is an `nfo:Folder` (the entry itself never is), in the graph `tracker:FileSystem`, for entries whose `nie:dataSource` is available.
- Every typed word must occur in the name. Both sides pass through `tracker:case-fold` and `tracker:unaccent`, so case and accents don't count.
- Names that start with the first word come first, then the most recently changed. The query returns at most 6 rows: the 5 that the card lists, and one that tells there are more (section 5.11).

The words are bound as parameters and never become part of the query text. `CONTAINS` compiles to SQLite's `GLOB`, so a typed `*` would match every file. Kompas brings each word to NFKD, because `tracker:unaccent` turns a full-width `＊` into `*`, and then wraps each `*`, `?` and `[` in brackets. `STRSTARTS` is a range comparison, so the order binds the first word a second time, without brackets. The first 8 words count; the rest are ignored, and so is a word of combining marks only, which would match every name.

**Rows.** The name is the file name, and the description is the folder and when the file last changed, such as "~/Documents/Finance · Yesterday", shortened in the middle so the date stays. The home folder is written as `~`, and the date comes from the shell's own `formatTimeSpan` (`js/misc/dateUtils.js`), which is translated. A missing time, which the index stores as 1970-01-01, shows no date. The icon is that of the content type `Gio.content_type_guess` finds from the name, which reads no file, or the folder icon.

A file name can hold any byte but `/` and NUL. Shown names and folders have a space for each line break and control character and lose the characters that change text direction, which could disguise an extension; the folder is isolated with U+2068 and U+2069. Ids and copied paths keep the original. A name that is not UTF-8 makes `get_path()` throw in GJS, so such a row shows its parse name and offers no Copy Path, and it never fails the card.

**When the index can't answer.** Kompas asks the Files provider for the same words when:

- the library or the schema `org.freedesktop.Tracker3.Miner.Files` is not installed (looked up through `Gio.SettingsSchemaSource`);
- both `index-recursive-directories` and `index-single-directories` are empty, so nothing is indexed;
- connecting, running the query or reading a row fails;
- there is no complete answer 2 seconds after the search started, connecting included. The library sets no limit on a query, so Kompas has its own timer. The timer marks the search as timed out before it cancels it, which tells it apart from a search that a new query cancelled.

After such a failure the Files provider answers until the popup closes, and the next opening tries the index again. A search that a new query or closing cancelled is not a failure, and a failure that arrives after the popup closed changes nothing. The provider stays pending until the index or the fallback has answered, so "No results" (section 8.1) does not flash. The log line has the GLib error domain and code, or the kind of any other error, never a name, a path or typed text. Missing or empty settings log nothing.

**Known limits.** The index leaves out hidden files, folders with a `.git` or `.nomedia` in them and what the user excluded in Settings, and so does Kompas. While the index is still being built it returns what it has. When the service stops in the middle of an answer, the library reports a normal end, so that one list can be short. Files on removable drives, and the bookmarks and mounted drives that the Files provider also lists, don't appear.

**Tests.** The shell harness serves an invented index: an in-memory `Tsparql.SparqlConnection` behind a `Tsparql.EndpointDBus` on the harness's own session bus, with an invented copy of its settings schema.

Ground: `libtinysparql/bus/tracker-bus.c`, `bus/tracker-bus-cursor.c`, `LITERAL_CONTAINS` in `core/tracker-sparql.c` and `common/tracker-parser-libicu.c` (tinysparql 3.12.0); `src/indexer/tracker-indexer-methods.c`, `src/indexer/tracker-indexing-tree.c` and the `org.freedesktop.Tracker3.Miner.Files` schema (localsearch 3.12.0). The layout of the index has no stability promise. No specification governs the name matching, the order, the limits or the fallback: our own design.

### 6.6 Apps by use

Apps of the same rank (section 6.1) stand in the order of how much you use them, and by name when GNOME counts no use (issue #308). The row part thus sorts by the pick history, the rank, the use, the name and the id.

GNOME Shell counts the time an app's windows have the focus and gives the apps in that order with `Shell.AppUsage.get_default().get_most_used()`. Kompas reads the list once per opening and keeps each app's place in it, so matching asks the shell nothing per app. Commands have no use and keep their order after the apps of their rank. An app's actions found by typing (section 7.5) follow their apps' use too. When you turn off application usage in GNOME's privacy settings, the shell counts nothing new and still gives the order it has saved. Kompas follows that, as the overview does.

Ground: `shell_app_usage_get_most_used` and `shell_app_usage_compare` in `src/shell-app-usage.c`, and `AppSearchProvider` in `js/ui/appDisplay.js` (tag 51.2). No specification governs the place of the use among the other rules: our own design.

### 6.7 Near matches

A query with one typing mistake, such as "firfox", still finds the app or command (issue #335, owner decision 2027-01-02). Near matches stand in the place of "No results" (section 8.1). They are listed only once the search has settled, with no search provider still running, and no source found anything. A typed host that waits and an answer count as a find; the web search row does not, because it is always there. So a good match never moves, files that arrive late never push a near match away, and nothing flickers in and out during one search. A changed query starts anew.

**One mistake** in the whole query counts: a missing, an extra or a wrong letter, or two neighbouring letters swapped (optimal string alignment distance 1). The texts are folded as in section 6.1. The query needs at least 4 letters, because one mistake in a shorter word leaves too little of it, and its first letter must be right. It is compared with the beginning of what starts at each word start of the name, so "firfo" and "firfox" both find Firefox, and "visaul studio" finds Visual Studio Code.

**What can match** is apps and commands, by their name only: a command by its translated and its English name. Keywords, descriptions, generic names, windows, quick links, snippets, scripts and an app's own actions are left out. Power commands and Clear Clipboard History are never near matches, so a typo never ends a session or deletes something (`allowsNearMatch` in `src/lib/near.ts` goes by the command's own action).

**The list** shows them as the row of icons of section 5.12, with no letters in bold. A name near at its start stands before one near at a later word, and otherwise they keep the order of section 6.1: apps before commands, apps by use and name, commands by name. The first is selected, the pick history promotes among them, and a pick is recorded as usual.

The rules are in `src/lib/near.ts`. The engine asks a source for `near()` (section 6.4) only when it lists nothing else, once per search unless that source's answer changes. The check stops at the first difference instead of filling a distance table, so it costs little over hundreds of apps.

Ground: no specification governs near matches: our own design.

## 7. Actions

### 7.1 Default and other actions

Enter runs the default action of the selected result.

| Result | Default | Other actions |
| --- | --- | --- |
| App | Open | New Window, Quit (only while the app runs), section 10.10 |
| Window | Switch | Close (only when the window can close) |
| Files result | Open | Show in Files, Copy Path, Search in (section 5.11) |
| Command | Turn On or Turn Off, section 10.1 while blocked; else Open, or sections 10.8 and 10.12 | section 10.10 |
| Web search | Open | none |
| Quick link | Open | section 10.10 |
| Snippet | Paste back | Copy, section 10.10 |
| Script | section 10.13 | section 10.13 |
| Answer (section 10.6) | Paste back | Copy, Open in Calculator |
| Provider result with `clipboardText` (Characters, Calculator) | Paste back or Copy (7.3) | Copy, Search in |
| Any other provider result | Open | Search in (section 5.11) |

Some results also have Show or Hide Preview (section 7.4). The labels use header capitalization, as the HIG asks for menu items (<https://developer.gnome.org/hig/guidelines/writing-style.html>) and the app menu uses (`js/ui/appMenu.js`).

**The action list.** Tab, Menu or Shift+F10 replaces the result list in place with the selected result's actions. The selected result stays as the first row, a header that cannot be selected, above one row per action, default first and selected. Enter or a click runs the action. Escape, Tab, Menu, Shift+F10, a click on the header (the list's back button) or typing returns to the results with that result selected. A secondary click on a result row, or a click on its actions button (section 5.6), opens the same list for that row. One action still opens a list. Late results (section 8.1) show after you return. The list uses Kompas's own rows, because a `PopupMenu`'s grab would sit inside Kompas's modal grab (section 5.5). The key handler sets the mode before it swaps the rows, and the rows hold no key focus, so the swap cannot re-enter the handler. Those clicks swap them from an idle callback, so no row is destroyed inside its own `clicked` handler; closing the popup or typing removes that callback (section 4.4). The header starts with `go-previous-symbolic`, the icon libadwaita 1.10 uses for back, and points right in a right-to-left list (owner decision 2026-12-20, issue #156; `src/arrow-icon.ts`). The whole header is an `St.Button` without key focus, named "Back" for a screen reader, and swaps the rows the same way. `onListKey` in `src/lib/action-list.ts` holds the key rules, with Menu and Shift+F10 as one key, `menu`, that acts as Tab does (section 5.6). No specification governs the look or the other keys of the action list: our own design.

**App and window actions.** Quit calls `app.request_quit()`, as the Quit item of the dash's app menu does. That call activates the app's exported `app.quit` action when it has one, and otherwise deletes every window that `can_close()`; the dash's menu shows Quit only while the app state is `RUNNING`, and so does Kompas. Close calls `window.delete(global.get_current_time())`, as the overview's close button does, and is offered only when `can_close()` is true, as in the window menu. Quit and Close are no pick for the history (section 8.2), because they end what you picked. Nor do a web search, a search through a quick link, an answer or a power command, which have actions of their own (sections 10.3 and 10.6 to 10.8). A command's action sets the state it names and never toggles (section 10.1).

A Files result comes from the provider whose `DesktopId` is `org.gnome.Nautilus.desktop`. Its two other actions depend on Nautilus using a URI as the result id, which the interface does not promise: ids "may be chosen freely by the provider" (`org.gnome.ShellSearchProvider2.xml`, GNOME Shell tag 51.2). Nautilus 51.2 returns the hit's URI (`search_finished_cb` in `src/nautilus-shell-search-provider.c`). Most are `file://`, but `trash:///`, bookmarks (which can be remote, such as `sftp://`) and mount locations appear too (`search_add_volumes_and_bookmarks`). Kompas offers the actions only when `GLib.Uri.peek_scheme(id)` finds a scheme, so a provider with another id format keeps only Open.

- **Show in Files** calls `ShowItems([id], "")` on `org.freedesktop.FileManager1` at `/org/freedesktop/FileManager1`, which Nautilus implements and D-Bus activates. It takes URIs and opens the parent folder with the file selected. When the call fails, Kompas logs the D-Bus error name and runs Open (`ActivateResult`) instead.
- **Copy Path** is offered only when `Gio.File.new_for_uri(id).get_path()` returns a path; for `trash:///` and most remote URIs it returns null, and the action is hidden.

Open calls `ActivateResult`, which in Nautilus launches the file with its default app and opens the location in Nautilus when that fails (`show_uri_callback`).

Ctrl+Enter, or a click with Ctrl held, opens a new window of the selected app, as the dash does (`AppIcon.activate` in `js/ui/appDisplay.js`, tag 51.2). Kompas reads Ctrl from `Clutter.get_current_event()` and calls `app.open_new_window(-1)`, where -1 means the default workspace, only when the app is running and `app.can_open_new_window()` is true; otherwise it calls `app.activate()`, which also starts a stopped app. `can_open_new_window()` is false for an app whose desktop file sets `SingleMainWindow=true` and for a unique GTK application without a `new-window` action, so Ctrl+Enter raises such an app as Enter does. `open_new_window()` uses the desktop file's `new-window` action, then the app's exported `app.new-window` action, and otherwise launches the app again. On a window result Ctrl changes nothing.

Every action closes the popup, except those it runs itself (5.9, 10.12). Activating a result also hides the overview when it is open, as `Main.activateWindow` does (`js/ui/main.js`); `Main.overview.hide()` touches no overview actor (section 5.1).

Ground: `_updateQuitItem` in `js/ui/appMenu.js`, `shell_app_request_quit` in `src/shell-app.c`, `js/ui/windowMenu.js` and `js/ui/windowPreview.js` (tag 51.2). For Files results, `src/nautilus-shell-search-provider.c`, `data/freedesktop-dbus-interfaces.xml`, `src/nautilus-freedesktop-dbus.h` and `src/nautilus-freedesktop-dbus.c` (`skeleton_handle_show_items_cb`) in Nautilus tag 51.2; <https://docs.gtk.org/glib/type_func.Uri.peek_scheme.html>, <https://docs.gtk.org/gio/type_func.File.new_for_uri.html> and <https://docs.gtk.org/gio/method.File.get_path.html>. `shell_app_open_new_window` and `shell_app_can_open_new_window` in `src/shell-app.c` (tag 51.2); `clutter_get_current_event` in `clutter/clutter/clutter-event.c` (Mutter 51.2), which returns NULL outside event handling; `SingleMainWindow` in the Desktop Entry Specification 1.5, section 6. No specification governs the keys or the actions per result: our own design.

### 7.2 Paste back

`PasteBack` in `src/paste-back.ts` runs paste back, and the plain module `src/lib/paste.ts` holds the terminal rule, the key steps, the order of sends and waits, and the log lines, and `src/lib/wait.ts` holds the time-limited wait (timers from `src/wait-host.ts`), all with Vitest tests.

A provider result whose metadata has a non-empty `clipboardText` (Calculator and Characters give one) pastes that text into the window that had focus before the popup opened. Paste back is its default action (section 7.1). Calculator's "Open in Calculator" result has none and keeps Open. Section 7.3 names the texts that are only copied.

Paste back does not call `ActivateResult`. In both apps that call only copies and shows a "copied" notification (Calculator copies the result itself, Characters relies on the caller copying `clipboardText`), a second write and a notice for text that already appears in place. Copy follows the shell: `ActivateResult` first, then the `clipboardText` copy, so the app's notification confirms it.

The sequence:

1. When the popup opens, Kompas stores `global.display.focus_window` and creates a virtual keyboard with `create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE)` on the backend's default seat, as the on-screen keyboard does (`js/ui/keyboard.js`).
2. On Enter or a click it closes the popup, which pops the modal grab. Every action takes the stored window and device first, except those the popup runs itself.
3. It sets the clipboard with `St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text)`. Only the keys must come after it; the prototype passed with the clipboard set before or after the close, 5 of 5 each.
4. It waits until `focus_window` is the stored window, on `notify::focus-window` with a limit of 250 ms. The prototype measured 0 ms in more than 60 runs, because `pushModal` moves only the stage key focus.
5. It sends the paste keys with `notify_keyval` and waits after each modifier until the seat state shows it (`global.get_pointer()[2]`): Ctrl and `CONTROL_MASK`; for a terminal, Shift and `SHIFT_MASK`; then `v`; then release Shift and Ctrl, each time waiting until the mask clears. Each wait has a 250 ms limit and polls every 10 ms, as the seat state has no signal. When a wait runs out, it releases every held key and sends nothing more. A popup over the overview first waits as a hotkey does (section 10.10). The keystroke is Ctrl+Shift+V when the focus window's app lists `TerminalEmulator` in its desktop file's `Categories`, otherwise Ctrl+V. The prototype passed Ctrl+V in a GTK 4 entry and Ctrl+Shift+V in Ptyxis 5 of 5; the other pairing fails (Ctrl+V in Ptyxis sends only byte 0x16, Ctrl+Shift+V in the GTK entry nothing). Kompas sends the lowercase keysym `v`, because a keysym on a higher shift level makes Mutter press Shift itself (`apply_level_modifiers_in_impl`).
6. Once Ctrl has cleared, Kompas disposes the device. When the popup closes without a paste, or an action pastes nothing, it disposes the device at once. When a wait in step 5 runs out, for example because you hold Ctrl yourself, it keeps the device for `disable()` to dispose. When `disable()` runs during a paste, it drops the device undisposed for the garbage collector.

The device is disposed only after the seat state shows its last key: `meta_virtual_input_device_native_dispose` clears the input-thread state at once, and a key event still queued then reads null state (`notify_keyval_in_impl`, SIGSEGV). In 1000 test pastes of Ctrl+Shift+V, disposing right after the keys or in an idle callback crashed the shell within 50; waiting as in step 5 passed all 1000.

Kompas pastes only when the seat had a keyboard of its own when the popup opened, so step 1 also notes whether `list_devices()` held a `KEYBOARD_DEVICE`. Mutter gives the Wayland seat its keyboard capability only while a keyboard device exists, and the client binds `wl_keyboard` asynchronously. On such a seat, keys from a device created just before the paste were lost in 2 of 3 prototype runs, even after `device-added`, and creating it at open did not close the race (1 of 10 harness runs). The shell cannot see whether a client has bound its keyboard, so Kompas sends no keys there. The case is rare: a physical or on-screen keyboard gives the seat a device.

Fallback: when the focus window does not return within the limit, no window had the focus at open, the seat had no keyboard of its own, or the device cannot be created, Kompas sends no keys. The text stays on the clipboard, and Kompas logs the reason without the text. Kompas cannot detect a paste that an app ignored.

**The fallback message.** On each of these four fallbacks Kompas shows the shell's OSD on the popup's monitor (section 5.3) with the `edit-copy-symbolic` icon and the label "Copied to clipboard", never the text. `showOsd` (`src/osd.ts`, shared with section 10.1) calls `Main.osdWindowManager.showOne(primaryIndex, icon, label)` with no level, and the OSD hides after 1.5 s. The OSD is the shell's, so `disable()` removes nothing. A paste that `disable()` interrupts shows nothing. A successful paste, a plain Copy and a paste stopped by a modifier wait (step 5) show nothing (HIG, do not distract). `showsCopiedMessage` in `src/lib/paste.ts` makes the choice.

Paste back fits the review guidelines' rules on clipboard access: it runs on Enter, a click or a hotkey you set yourself (section 10.10), ships no shortcut for clipboard data and shares the clipboard with no third party. `metadata.json` says that Kompas copies and pastes the results you choose.

Ground: `SearchResult.activate()` in `js/ui/search.js` and `activateResult` in `js/ui/remoteSearch.js` (GNOME Shell tag 51.2) call `ActivateResult` and then copy `clipboardText`; `pushModal` in `js/ui/main.js`; `search-provider/search-provider.vala` (gnome-calculator tag 51.1) and `src/searchProvider.js` (gnome-characters tag 51.0); `lookup_device_capabilities` in `src/wayland/meta-wayland-seat.c` and `src/backends/native/meta-virtual-input-device-native.c` (Mutter 51.2); `js/ui/osdWindow.js`; the HIG design principles (<https://developer.gnome.org/hig/principles.html>); the `TerminalEmulator` category in the Desktop Menu Specification's additional category registry (<https://specifications.freedesktop.org/menu/latest/additional-category-registry.html>); <https://gjs.guide/extensions/review-guidelines/review-guidelines.html>. The measurements are the checks in `tests/shell/kompas-test@local/paste-checks.js`: `paste-gtk-entry`, `paste-terminal` and `paste-terminal-ctrl-v` for the keystroke, `paste-no-seat-keyboard` for the seat without a keyboard, `settle-needs-free-modifier` for the disposal, and `paste-fallback` for the message. No specification governs the sequence, the 250 ms limits, the terminal rule, skipping `ActivateResult`, or the icon and monitor of the fallback message: our own design.

### 7.3 Provider results

The action runner calls `ActivateResult` for a provider result (section 6.3). When a provider result carries `clipboardText` in its meta, Kompas copies that text after the call, as the shell does in `SearchResult.activate()` (`js/ui/search.js`, tag 51.2). Kompas does so in its own runner and leaves the shell's class alone. Of the actions in section 7.1, Open and Copy make this call; Paste back skips it (section 7.2), Copy Path makes no D-Bus call, and Show in Files calls `ActivateResult` only when `ShowItems` fails. `clipboardText` is a shell convention: the interface XML documents only the meta keys `id`, `name`, `icon`, `gicon`, `icon-data` and `description`, so a provider may leave it out.

A text with a line break or another control character (`\p{Cc}`, `\p{Zl}` or `\p{Zp}`) is only copied. The provider chooses the text and the row does not show it, and in a terminal without bracketed paste a line break runs what stands before it. An app in a sandbox could reach your account that way. Your own snippets and clipboard items keep their line breaks, because you wrote or copied them. No specification governs this: our own design.

Ground: `SearchResult.activate()` in `js/ui/search.js` and `getResultMetas` in `js/ui/remoteSearch.js` (tag 51.2); `data/dbus-interfaces/org.gnome.ShellSearchProvider2.xml` for the documented keys.

### 7.4 Show Preview and keys in the list

**Which results offer Show Preview.** A result offers it where the pane shows more than its row or tile does: a `file:` result, an app with a description or a running app, every command (a tile shows no description), a snippet and a clipboard item. A window, a quick link, an answer and any other provider result offer none, because the pane repeats their row; it can show a long line in full. Every result that offers it has other actions already, so no result gets an actions button for the preview alone. It is the last action, except on a Files result, where Search in ends the list (section 5.11).

**Keys in the list.** An action that a key runs from the results and from the list shows that key at the end of its row, dimmed as a description: F9 beside Show or Hide Preview, and Ctrl+Enter beside New Window. In the list, Ctrl+Enter runs New Window (section 7.1) whichever row is selected, and acts as Enter when the result offers none; a click with Ctrl held runs the row you click. No other action has a key of its own, and Enter runs the selected row, so no row shows it. A screen reader reads the key as the row's description (a `DESCRIBED_BY` relation). libadwaita 1.10 draws a menu item's shortcut at its end, dimmed (`accelerator` in `src/stylesheet/widgets/_menus.scss`); GNOME Shell 51.2's menus show none. No specification governs which actions show a key: our own design.

### 7.5 An app's own actions

A desktop file can name actions of the app, such as New Private Window (issue #309). The action list of an app shows, in this order: Open, New Window, the app's own actions, Quit, and then Kompas's other actions (section 10.10). At most 8 of the app's own are listed, in the order of its desktop file. The names come translated from `get_action_name()`. An action with the id `new-window` is left out, because Kompas's New Window runs the same one.

Each runs as in the dash, with `Shell.App.launch_action(id, global.get_current_time(), -1)`. It counts as a pick of the app. Kompas reads the actions from the `Shell.App`, which launches them: the shell keeps an app's info when only its actions change. An action the app no longer names runs nothing and logs one warning.

**Finding one by typing.** A query of two or more words also finds an action, when every word is in the app's name or the action's name, at least one is in the app's, and at least one of two letters or more is in the action's alone. The tile shows the app's icon and the action's name, and its description is the app's name. It ranks after every other match of an app or command, and each app gives at most 2. So "firefox private" finds New Private Window, and "private window" finds nothing new, because every browser has one. The id `new-window` is left out here too. Its result id is `app-action:`, the app's id, `:` and the action's id, its actions are Open and, when section 8.5 applies, Forget Picks. A pick is recorded like any other, and the apps source resolves the id, so it can stand among the recent picks (section 8.4).

Ground: `setApp` in `js/ui/appMenu.js`, `shell_app_launch_action` in `src/shell-app.c` and `app_is_stale` in `src/shell-app-system.c` (tag 51.2); `g_desktop_app_info_list_actions` and `g_desktop_app_info_launch_action` in `gio/gdesktopappinfo.c` (GLib 2.90.2); "Additional applications actions" in the Desktop Entry Specification, section 11. GLib's own search looks at no action names. No specification governs the order, the limits or the search: our own design.

## 8. Ranking and pick history

### 8.1 Ranking

The list holds the parts of section 5.10. The row part has apps and commands: an app ranks by sections 6.1 and 6.6 and a command by the name and keyword tiers of that section, and within a tier apps come before commands, which sort by folded name, then id (owner decision 2026-12-23). Each card keeps the order its source gave it: windows as section 6.2 says, quick links and snippets by the name tiers, and a provider in the order it returned its results. The cards Quick Links, Snippets and Windows list at most 5 results, a provider card at most 5 and the row part as many as fit one line (section 5.12), so the list scrolls when providers answer.

Cards arrive as providers answer, and a card can arrive above the ones listed. The popup adds, changes or removes a card in place, and a row whose result did not change keeps its actor, so a click under way is not lost (section 6.4). Until you move the selection for the current query, the first result stays selected and the list shows the top. A selection key, a hover or opening a result's actions counts as moving it, even onto the row already selected. Your row then stays selected while listed (else the first result, section 10.3), and the list keeps its scroll position, scrolling only to show that row (`QueryChoice` in `src/lib/selection.ts`; owner decision 2026-12-23, issue #242). Enter runs the row selected when the key is handled, without delay, even if a late result just landed on top. A card for older terms never reaches the list.

The pick history only promotes. Within the row part and within each card, results with a history score come first, highest first, and the rest keep their order. An entry applies when its stored prefix starts with the typed query, after both are folded as in section 6.1. A result's score is the sum of the scores (section 8.3) of every entry for it that applies. The row part is promoted before its cut: Kompas asks the app and command sources for every match, promotes, and then cuts, so a picked result can rise from beyond the cut. A card is promoted after its source cut it (section 5.10). A provider card is promoted after each arrival, and the history never changes the order of the cards. Activating a result records a pick under the query that listed it.

**No results.** When a query lists no result, near matches included (section 6.7), a dimmed "No results" label shows below the entry once no search provider is still running for it. The rule is `showsNoResults` in `src/lib/search-status.ts`: the query does not fold to nothing (section 5.7), no result is listed (the web search row of section 10.3 is not one), and every provider asked for the query has answered or failed. A provider is running from the new query until it settles: during the 150 ms delay of section 6.3, before any provider is asked, and then until its `GetInitialResultSet` and, when it found ids, its `GetResultMetas` returned. A call that fails, a provider that is not running and a call that hits the 5 second timeout of section 6.3 all count as failed. With no provider enabled, or a provider search that throws (section 4.7), the query settles when the delay ends. `ProviderSource` reports each provider's outcome through the same `changed()` call that brings late groups, and an outcome for older terms is dropped as their groups are, through the cancelled `Gio.Cancellable`. So the label does not flicker while you type: each keystroke starts a new delay, which hides it at once, and a late result hides it as it arrives. Neither the empty query, whatever `empty-state` lists, nor the action list shows a label.

The label is an `St.Label` in the popup's box between the entry and the result list, outside the list, so Up, Down and Enter never reach it. It is centred, has 0.5em by 1em of padding, and is dimmed with the opacity of a row's description (section 5.2), because St's CSS has no opacity property. A screen reader reads its text: an `StLabel`'s accessible has the role `ATK_ROLE_LABEL` and takes the label's text as its name. The string is translated (section 5.8). While providers run, nothing shows.

Ground: No specification governs the order of a card, the history promotion, the summed score or promoting before the cut: our own design. `_updateSearchProgress` and the `searchInProgress` getter in `js/ui/search.js` (tag 51.2) show "No results" when no provider display has a result, no search is starting and no provider is in progress; `_doProviderSearch` there clears a provider's progress in a `finally`, so a provider that fails counts as done. The overview styles the text as `.search-statustext`, `%title_1` at 80% of the foreground colour, centred in the results area (`data/theme/gnome-shell-sass/widgets/_search-results.scss`, tag 51.2). The HIG gives an empty search results view a symbolic placeholder that is subtle, with text in a neutral tone (<https://developer.gnome.org/hig/patterns/feedback/placeholders.html>). `st_label_accessible_get_name` and `st_label_accessible_initialize` are in `src/st/st-label.c` (GNOME Shell tag 51.2). No specification governs the smaller type, the 70% opacity, the place below the entry, leaving out the placeholder's icon or leaving out "Searching": our own design, so the popup stays one compact box.

### 8.2 Pick history file

History is one JSON file in Kompas's own folder under the user data directory that `GLib.get_user_data_dir()` returns: `$XDG_DATA_HOME`, or `~/.local/share` when that is unset. Each entry stores the typed prefix, the chosen result id, a pick count and the time of the last pick. Kompas stores no other typed text, and does not record the actions that section 7.1 leaves out, nor Enter on a blocked command (section 10.1). The shell gives an extension no data folder of its own (`ExtensionBase` in `js/extensions/sharedInternals.js`, tag 51.2, offers `uuid`, `dir`, `path`, `getSettings` and `initTranslations`), so Kompas builds the path itself.

The file is `kompas/history.json` in that directory, a JSON object `{"version": 1, "entries": [...]}`. Each entry has exactly the fields `prefix` (the query, folded and trimmed as in section 6.1), `id`, `count` (an integer of at least 1) and `lastPick` (milliseconds since the Unix epoch). Two entries with the same prefix and id are added up. The file holds at most 500 entries; when a pick would exceed that, the entries with the lowest score (section 8.3) are dropped.

`enable()` reads the file with `Gio.File.load_contents_async`. A pick made before the read finishes counts in memory and is added to the loaded entries. Kompas writes the file after each pick with `Gio.File.replace_contents_bytes_async`, which replaces a local file atomically and holds its bytes until it is done; `replace_contents_async` does not copy its buffer, which a JavaScript caller cannot keep alive. The write passes `G_FILE_CREATE_PRIVATE`, so a new file is readable by the user only, and it creates the `kompas` folder first when it is missing. One write runs at a time: picks made during a write are saved by one more write after it. `disable()` cancels the read and any pending write through one `Gio.Cancellable`, which leaves the old file in place.

When the file is missing, Kompas starts with an empty history and creates the file on the first pick. When the file cannot be read (permissions or an I/O error), Kompas runs with an empty history in memory, logs one warning with the GLib error domain and code, and never writes over the file. When the file parses badly, has an unknown version or holds an entry of the wrong shape, Kompas moves it once to `history.json.corrupt`, starts with an empty history and logs one error without the file's contents (section 4.6). The move deletes an older `history.json.corrupt` first, because `Gio.File.set_display_name_async` refuses an existing target. When the move fails, Kompas runs read-only as for an unreadable file. A failed write logs one warning with the error domain and code and keeps the picks in memory; the next pick tries again. No log line names the file's path, a prefix or the file's contents.

Ground: <https://specifications.freedesktop.org/basedir/0.8/> for `XDG_DATA_HOME`; `GLib.get_user_data_dir()` as the shell uses it in `js/misc/fileUtils.js` (tag 51.2); `g_file_replace`, `g_file_replace_contents_async` and `g_file_replace_contents_bytes_async` in `gio/gfile.c` (GLib tag 2.90.2) for the atomic replace, the private flag and the buffer; `G_FILE_CREATE_PRIVATE` in `gio/gioenums.h`; `g_local_file_set_display_name` in `gio/glocalfile.c` (GLib tag 2.90.2) for the refused target. No specification governs the file format, the cap, the merge of early picks, the retry or the recovery: our own design.

### 8.3 Decay

Older picks count for less, so an old habit fades out over a few weeks. An entry's score is `count × 0.5^(age / 14 days)`, where the age is the time since its last pick: a pick from 4 weeks ago weighs a quarter and one from 8 weeks ago about 6 percent. The ranking code is plain TypeScript with unit tests.

Ground: No specification governs this: our own design.

### 8.4 Recent picks

The empty state `recent` (section 5.7) reads the five most recent picks from the same file, merged by result id, so a result picked under several prefixes shows once. It shows apps, commands, quick links, snippets and windows that are still open. A command resolves while its module lists it, so one whose service has gone is dropped like a closed window. A provider result is left out: its id is only valid for `GetResultMetas` when a result set returned it (`org.gnome.ShellSearchProvider2.xml`), and storing its name would put more user data on disk. Provider picks still count in ranking. Kompas walks the picks newest first, skips provider ids, resolves each remaining id through the sources (section 5.7) and drops the ones that no longer resolve, until it has five; `src/lib/empty-state.ts` holds that filter.

A pick from the empty state is recorded under the empty prefix. That entry moves the result up the recent picks and never applies to a typed query, because a stored prefix applies only when it starts with the folded query (section 8.1) and no non-empty query is a prefix of the empty string.

Ground: No specification governs this: our own design.

### 8.5 Forgetting a pick

A result that the history moved up for the query you typed has the action Forget Picks, last in its list, also after Search in (issue #313). The engine adds it, because a source knows neither the history nor the query. It is there when an entry of the history for that result applies (section 8.1), and for no other result. In the empty state every pick applies, so there it takes a result out of the recent ones.

The popup runs the action itself and stays open, as it does for the preview (section 5.9). It removes every entry with that result's id, under every text, and not the alias or hotkey you gave it. Then the engine puts its list together again from the answers it has, without searching again (the empty state reads its ids and resolves them anew), and the popup returns to the results with the same query and that result still selected when it is listed. The file is written at once by the rules of section 8.2. A pick made before the file was read is dropped as well, and the file's entries for that id are left out when the read ends, so a forgotten pick does not come back. Two limits follow from section 8.2: a `disable()` during the write leaves the old file, and a file that Kompas could not read is never written. There is no Undo, because picking the result again teaches Kompas the same.

Ground: No specification governs this: our own design.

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

`popup-width` and `list-rows` carry a schema `<range>`, so GSettings refuses a value outside it. The popup reads `popup-width` and `list-rows` each time it opens and sets them as inline styles: the box's `width` in em, and the result list's `max-height` as `list-rows` units of 3.75em, of which a row takes 2.6em (`popupSize` in `src/lib/size.ts`). Both are in em, so they grow with Large Text as the rest of the popup does (section 5.2), and a change applies at the next open. The width moves in steps of 5em in the preferences window, while the schema takes any value in its range. The owner chose these two settings and their ranges (issue #157, owner decision 2026-12-20) and the default width of the cards (section 5.10). No setting cuts the results: the width decides the row of icons (section 5.12), and each card shows at most 5, as a provider does in the overview. No specification governs the units, the ranges or the steps: our own design. `empty-state` is a schema `<enum>` (`org.gnome.shell.extensions.kompas.EmptyState`), so GSettings rejects any other value; the code still narrows the string it reads and falls back to `recent` for a value it does not know. Mutter requires a keybinding key to be a string array, and a key missing from the schema aborts the shell, so the schema and the code use one constant for each name: `TOGGLE_KEY`, `POPUP_WIDTH_KEY`, `LIST_ROWS_KEY`, `WEB_SEARCH_URL_KEY`, `QUICK_LINKS_KEY`, `SNIPPETS_KEY`, `CLIPBOARD_HISTORY_KEY`, `CLIPBOARD_SKIP_APPS_KEY`, `ALIASES_KEY`, `HOTKEYS_KEY`, `HOTKEY_SLOTS`, `SCRIPTS_KEY`, `WELCOME_SHOWN_KEY` and `PREFS_REQUEST_KEY` in `src/lib/settings.ts` and `EMPTY_STATE_KEY` in `src/lib/empty-state.ts`, shared by the extension and the preferences window. The settings are read with `Extension.getSettings()`, which loads the schema from the extension's `schemas/` folder.

A value stored for a key that has left the schema, such as an earlier `popup-scale`, stays in the backend and does nothing. GSettings reads a key only at the path of a key the schema has (`g_settings_read_from_backend` in `gio/gsettings.c`, GLib 2.90.2), and it drops a change notification for a key the schema lacks (`settings_backend_changed` and `settings_backend_keys_changed`, same file). The keyfile backend reads one path at a time as well (`get_from_keyfile` in `gio/gkeyfilesettingsbackend.c`, same tag). With GLib 2.90.2 and the keyfile backend, `gsettings list-recursively` and `gsettings set` on the schema without the key run without a warning while the file still holds the old value.

Ground: `getSettings()` reads the schema id from `settings-schema` in `metadata.json` (`js/extensions/sharedInternals.js`, tag 51.2); `meta_display_add_keybinding` in `src/core/keybindings.c` (Mutter 51.2) requires the string array; the schema id, path and file name follow <https://gjs.guide/extensions/review-guidelines/review-guidelines.html> and <https://gjs.guide/extensions/development/preferences.html>; the `<range>` element is in the GSettings schema format (<https://docs.gtk.org/gio/class.Settings.html>). No specification governs the range: our own design.

### 9.2 Preferences window

`prefs.js` (`src/prefs.ts`) fills the `Adw.PreferencesWindow` of GNOME Shell's preferences host, which calls `fillPreferencesWindow(window)` on the extension's `ExtensionPreferences` subclass and then shows the window. One page has groups for the shortcut, results, web search address, quick links, snippets, scripts, clipboard history (section 10.11), aliases with hotkeys, and the keyboard (section 9.3). The results group has the empty state as an `Adw.ComboRow`, and the popup width (30 to 80 in steps of 5) and the list's height (4 to 20) as `Adw.SpinRow`s. `Gio.Settings.bind()` binds each spin row; the combo row writes the enum nick and follows `changed::empty-state`. The search address is an `Adw.EntryRow` with an apply button. An address that section 10.3 refuses is not saved: the row gets the `error` style and the group's description says why. The shortcut row's subtitle names a clash.

Preferences run in a separate process without the shell's code and must not import Clutter, Meta, St or Shell, so the conflict check reads GSettings and D-Bus only. `src/dbus.ts` is the one D-Bus call helper, shared with the shell's search providers (section 6.3); it connects no signals, because the preferences process has no `connectObject` (section 4.3).

libadwaita has no widget that captures a shortcut, so activating the shortcut row opens an `Adw.Dialog` with a `Gtk.EventControllerKey` in the capture phase. Each press is read as gnome-control-center's shortcut editor reads it: Shift counts as a modifier, the key is the one the keycode gives without the modifiers held (`Gdk.Display.translate_key`), lowercased, with `ISO_Left_Tab` read as `Tab`, and Caps Lock is dropped. `decideCapture` in `src/lib/capture.ts` then decides: a modifier key alone waits, a bare Escape cancels, a bare BackSpace removes the shortcut, a press that `Gtk.accelerator_valid()` refuses (Tab under a modifier excepted) or that the normaliser cannot read is refused, and so is a letter, digit or space with no modifier or Shift alone, because it would stop that character from being typed anywhere. So are the keys GNOME refuses, such as Home, Return and the arrows. Any other press is saved as `[Gtk.accelerator_name()]` and closes the dialog. While the dialog is mapped, the window calls `Gdk.Toplevel.inhibit_system_shortcuts()`, so a keystroke that GNOME Shell would act on reaches the dialog; the shell may ask the user first (`js/ui/inhibitShortcutsDialog.js`).

The conflict check compares the chosen key with three read-only sets of bindings:

1. **GNOME:** the keys of `org.gnome.desktop.wm.keybindings`, `org.gnome.mutter.keybindings`, `org.gnome.mutter.wayland.keybindings`, `org.gnome.shell.keybindings` and `org.gnome.settings-daemon.plugins.media-keys`, plus the custom shortcuts at the paths in the media-keys key `custom-keybindings` (relocatable schema `org.gnome.settings-daemon.plugins.media-keys.custom-keybinding`, key `binding`). A schema is opened only when `Gio.SettingsSchemaSource.get_default().lookup(id, true)` finds it, because settings-daemon may be missing.
2. **Other extensions:** each active extension other than Kompas (state `ACTIVE`, the `d` value 1, which an enabled extension that failed to load does not reach), from `ListExtensions()` on `org.gnome.Shell.Extensions`. The window reads the `as` and `s` keys of the schema named in the entry's `settings-schema`, as the shell's scan does (section 5.4). This is a heuristic, because a key that holds an accelerator string is not always a keybinding.
3. **Apps' portal shortcuts:** the shortcuts the user approved for an app that asked for them through the `org.freedesktop.portal.GlobalShortcuts` portal. xdg-desktop-portal-gnome shows gnome-control-center's approval dialog, then grabs the keys through the shell's `GrabAccelerators`. gnome-control-center stores the user's approval in GSettings: the key `applications` (`as`) of `org.gnome.settings-daemon.global-shortcuts` lists the app ids, and each app has the relocatable schema `org.gnome.settings-daemon.global-shortcuts.application` at `/org/gnome/settings-daemon/global-shortcuts/<app id>/`, whose key `shortcuts` (`a(sa{sv})`) holds one `(shortcut id, {"description": s, "shortcuts": as})` entry per shortcut. The accelerators are written by `gtk_accelerator_name_with_keycode()`, which spells the modifiers `<Shift>`, `<Control>`, `<Alt>`, `<Meta>`, `<Super>` and `<Hyper>` and the key as its lowercase keyval name, or as a `0x` keycode when there is no keyval. These are the shortcuts the user approved, not the live grabs: the portal's `ListShortcuts` answers only the app that owns the session, and the shell serves `GrabAccelerators` only to senders on its allow-list. The schemas are undocumented, so a later GNOME may move them.

Both sides are normalised in one plain TypeScript module, which the shell's log check (section 5.4) shares: modifier aliases merge (`<Super>` and `<Mod4>`, `<Primary>`, `<Control>` and `<Ctrl>`), modifiers compare as a set, and a single-letter key compares in lowercase. On a clash the shortcut row shows `Also used by:` and the other binding's schema summary (`Gio.SettingsSchemaKey.get_summary()`), the name the user gave a custom shortcut, the other extension's name or the app id of a portal shortcut. The portal shortcut's description stays out, because the app wrote it. A key without a summary shows its schema id and key.

The window runs the check when it opens and on each `changed::kompas-toggle`; a newer check discards an older result. A change elsewhere shows at the next shortcut change or opening. `findClashLabels` in `src/lib/shortcut-check.ts` reads the three sets: a set that fails, such as a `ListExtensions()` call that the shell does not answer within 5 seconds, is logged as `<set> failed` with the error name and top stack frame and counts as empty, so the other two sets still show their clashes.

Ground: <https://gjs.guide/extensions/development/preferences.html>; <https://gjs.guide/extensions/review-guidelines/review-guidelines.html> for the import rule; `org.gnome.Shell.Extensions.xml` for `ListExtensions`, and `js/ui/extensionSystem.js` (tag 51.2); the installed schema files of GNOME Shell, Mutter and settings-daemon 51 for the schema ids. For the portal set: `data/org.gnome.settings-daemon.global-shortcuts.gschema.xml.in` (gnome-settings-daemon tag 51.1, the same as the installed schema file); `cc_keyboard_manager_store_global_shortcuts`, `cc_keyboard_manager_get_global_shortcuts` and `append_sections_from_global_shortcuts_settings` in `panels/keyboard/cc-keyboard-manager.c` and `cc_keyboard_item_store_to_global_shortcuts_variant` in `panels/keyboard/cc-keyboard-item.c` (gnome-control-center tag 51.2.1); `gtk_accelerator_name_with_keycode` and `gtk_accelerator_name` in `gtk/gtkaccelgroup.c` (GTK tag 4.24.2); `shell_grab_accelerators_done` in `src/globalshortcuts.c` (xdg-desktop-portal-gnome tag 51.0), which answers success whatever ids the shell returns; `src/core/keybindings.c` (Mutter 51.2); `path_is_valid` in `gio/gsettings.c` (GLib tag 2.90.2). For the entry row: `src/adw-entry-row.c` (libadwaita tag 1.10.0), which shows the apply button only for text you edit. For the window: `js/extensionPrefsDialog.js` and `js/extensionsService.js` of `org.gnome.Shell.Extensions.src.gresource`; `serializeExtension` in `js/misc/extensionUtils.js` (tag 51.2) packs every number of `ListExtensions()` as `d`. For the capture: `on_key_pressed_cb`, `inhibit_system_shortcuts` and `uninhibit_system_shortcuts` in `panels/keyboard/cc-keyboard-shortcut-editor.c` and `normalize_keyval_and_mask`, `is_valid_binding` and `is_valid_accel` in `panels/keyboard/keyboard-shortcuts.c` (gnome-control-center tag 51.2.1); `gdk_toplevel_inhibit_system_shortcuts` (<https://docs.gtk.org/gdk4/method.Toplevel.inhibit_system_shortcuts.html>). No specification governs the conflict check or the normalisation, nor folding the portal shortcuts into it, nor the labels or the page layout: our own design.

### 9.3 The popup's keys in the window

The Keyboard group, the last on the page, has one row, Keyboard Shortcuts, which opens an `Adw.ShortcutsDialog` with the popup's keys, as Ctrl+? does, in the window and in the popup (section 5.6). The keys include Page Up and Page Down, Ctrl+, and Ctrl+?. One dialog shows at a time. The HIG gives an app that dialog and that shortcut (<https://developer.gnome.org/hig/reference/keyboard.html>), and libadwaita has the dialog from 1.8 (`src/adw-shortcuts-dialog.c`, tag 1.10.0). The list follows `src/keys.ts` and the popup's Backspace in the clipboard view and in a script's view; no specification governs its wording: our own design. `src/prefs-keyboard.ts` takes gettext as an argument, so the headless harness can build the dialog in a Gtk client of its own.

### 9.4 What the preferences tell a screen reader

A form's error, a refused shortcut and the web search's "Not saved" are read out with `gtk_accessible_announce()`, a form's error only when its text changes and a refused press each time. The text field that holds what can't be saved gets the accessible invalid state, and in a quick link's or snippet's dialog an error message relation to the label that says why (<https://docs.gtk.org/gtk4/iface.Accessible.html>, GTK 4.24). A remove button in a list is named after its row, such as "Remove Approval of backup.sh", because each row has one. The headless harness reads all this in a Gtk client of its own (`tests/shell/kompas-a11y-client.js`). No specification governs when Kompas announces: our own design.

## 10. Commands

A command is a result that changes a setting of the session, opens Kompas's own preferences (section 10.2) or GNOME's screenshot view (section 10.18), or locks, suspends or ends the session (section 10.8). `CommandSource` (`src/sources/commands.ts`) is one source for the query engine (section 6.4) that holds a list of command modules, each in its own file (`src/commands/`) behind one interface: a fixed id, its name and keywords, its icon, its state now, the signals it follows while the popup is open, running an action, and the texts of its OSD, or none. Commands are their own result kind with their own actions (section 7.1) and the ids `command:<id>`, such as `command:dark-style`. The decisions in this section are the owner's (2026-12-20, issue #19), from a design round with mockups and a check of each route against its source.

### 10.1 Command rows

A command stands among the apps as a tile: an icon and the command's name with the matched part in bold (section 5.2). Its description is for a screen reader and the preview pane (section 5.12). Commands match their name and a short list of keywords, as apps match theirs (section 6.1), and they rank among the apps in the row part, by match and pick history (section 8.1). They get no card of their own and no prefix of their own: search stays global, and no typed prefix limits a search to one source (owner decision 2026-12-19 on #19; <https://developer.gnome.org/hig/patterns/nav/search.html>). A recent command shows in the empty state `recent` as a recent app does.

A command that switches something on or off shows its current state as a small badge under its name, "On" or "Off", and its description names what Enter does ("Turn on", "Turn off"). The badge reads as the shell's quick settings toggles do. "On" is filled with the accent colour behind the accent text colour, and "Off" is a neutral surface mixed from the text colour. Both come from the shell's own classes, `.button.default` and `.button`, which each of the dark, light and high contrast stylesheets defines, so no fixed colour is used and the state shows in more than the word. The result passes the badge's text and whether it is active, so the tile code looks at no kind. A command with no state has no badge (the preferences command, section 10.2). A module reports a state of `on`, `off`, `blocked` or none, or null when the command is not to be listed. A module whose `state()` or `open()` throws is logged by its id and left out, and the other commands still list (section 4.7). A switch would suggest that you click the switch itself, while Enter and a click act on the whole row. The row follows the state while the popup is open (section 6.4), so a change made in quick settings shows at once. A screen reader reads the badge and the description with the tile (section 5.12).

A command that switches offers explicit actions, `turn-on` or `turn-off`, and never "toggle", so a state that changes while the action list is open cannot turn your choice around. A command without a state offers `open` alone, and its description reads "Open"; a power command has an action and descriptions of its own (section 10.8). Enter or a click runs the command and closes the popup (section 5.5); only Clipboard History keeps it open (section 10.12). A pick is recorded in the history like any result, except on a blocked command.

A command whose effect you cannot see on screen (caffeine, Wi-Fi, Bluetooth, airplane mode) shows the shell's OSD on the popup's monitor with the command's icon and its new state, as the paste back fallback does (section 7.2). The OSD waits until the state has switched, for at most 2 seconds: "Caffeine on" or "Caffeine off". When the call fails or the state does not follow, the OSD says that it did not work, such as "Could not turn on Wi-Fi", and the log gets the D-Bus error name only (section 4.7). A failed call shows that message when the 2 seconds are over. Each of the four texts is one translatable sentence, because Dutch puts the words in another order. Dark style needs no OSD, because the screen changes.

`SwitchReports` in `src/lib/switch-report.ts` does the wait for every command. It reads the module's `state()` every 50 ms after the action ran, because the popup, and with it the module's signals of `open()`, is gone by then. When you switch a command again during its wait, only the newer switch shows an OSD. `disable()` ends each wait without one.

A command whose service or hardware is missing is not listed (section 10.2). The shell greys out or hides its own toggle when a hardware switch blocks it. Kompas lists such a command with the state `blocked`, which goes before on and off. Its badge reads "Blocked" in the plain style, and it offers one action, `show-block`, whose label is also the description, such as "Turned off by a hardware switch". Enter or a click closes the popup and at once shows an OSD that names the switch, "Wi-Fi is turned off by a hardware switch". It writes nothing and is not recorded (section 8.2). The module supplies both texts, because a switch can also force a state on, as the one for airplane mode does. A switch that turns blocked during the 2 seconds after a switch ends in the failure text.

The name and the keywords are translated. The keywords are one string with the words separated by semicolons, as in a desktop file, and the English name and keywords match as well, so a command found in a manual or online works in every language. The English name ranks by the name tiers and the keywords by the keyword tier (`rankCommands` in `src/lib/commands.ts`, which calls `rankApps`), and a match on the English name bolds nothing while the translated one shows (section 5.2). A tier sorts by folded name, then id.

Ground: the HIG search pattern above; `.button` and `.button.default` in `gnome-shell-dark.css`, `gnome-shell-light.css` and `gnome-shell-high-contrast.css` (tag 51.2), and `-st-accent-color` and `-st-accent-fg-color` in `st-theme-node.c`; `showOne(monitorIndex, icon, label)` of `OsdWindowManager` in `js/ui/osdWindow.js` (tag 51.2), which takes a `Gio.Icon` and hides the level bar when no level is given; the `Keywords` format in the Desktop Entry Specification, section 6. No specification governs the row, the badge and its colours, the OSD texts, the 2 seconds, the 50 ms or the hardware rule: our own design.

### 10.2 Routes

Each command changes the state that the shell's own quick settings toggle changes, through D-Bus or GSettings, never through the toggle's actor or its private members.

- **Dark style:** writes the `color-scheme` key of `org.gnome.desktop.interface`: `prefer-dark` to turn it on and `default` to turn it off, as the toggle does (`_toggleMode` in `js/ui/status/darkMode.js`, tag 51.2). It is on when the key is `prefer-dark`, and the row watches `changed::color-scheme`. The toggle also fades the screen with the shell's internal `screenTransition`, which Kompas leaves out. Apps follow the key through the `org.freedesktop.appearance` portal key (xdg-desktop-portal-gnome 51.0 `src/settings.c`). The shell turns light only for `prefer-light`: `default` leaves its panel and quick settings dark (`getStyleVariant` in `js/ui/main.js`, and `colorScheme: 'prefer-dark'` in `js/ui/sessionMode.js`, tag 51.2). Kompas uses the shell's stylesheet, so it looks like the panel and stays dark too (owner decision 2026-12-23, #244). Icon: `dark-mode-symbolic`, from the shell's own resources (`/org/gnome/shell/icons/scalable/actions/` in `gnome-shell-icons.gresource`, which `StTextureCache` adds to its icon theme, `st-texture-cache.c`). The name is "Dark Style", as the toggle's title is, with the keywords "dark mode", "night", "theme", "appearance", "color scheme" and "light mode". `prefer-light` counts as off. A write the settings refuse, such as a locked key, is logged as `dark style: color-scheme was not written`.
- **Caffeine:** keeps the session from going idle, so the screen neither dims nor blanks, with `Inhibit(app_id, 0, reason, 8)` on `org.gnome.SessionManager`, where 8 is the idle flag, and `Uninhibit(cookie)` to end it. The app id is the extension's UUID. The reason must not be empty, and a person can read it (`gnome-session-inhibit --list`), so it is translated: "Caffeine is turned on". The shell's own interface XML holds no `Inhibit`, so Kompas makes both calls itself, with `NO_AUTO_START`. The state is whether Kompas holds a cookie; `IsInhibited(8)` is not used, because it is true for any app's inhibitor. It is listed while `org.gnome.SessionManager` has an owner. Section 10.5 covers the cookie's lifetime. The name is "Caffeine", with the keywords "keep awake", "screen", "sleep" and "idle". Icon: `preferences-desktop-screensaver-symbolic`.
- **Wi-Fi:** sets `WirelessEnabled` on `org.freedesktop.NetworkManager` on the system bus. It is on when that property is true, blocked when `WirelessHardwareEnabled` is false, and listed when `NetworkingEnabled` is true and `RadioFlags` has bit `0x1`, a Wi-Fi device or rfkill switch. A property that is missing or has another type unlists it. The name is "Wi-Fi", with the keywords "wifi", "wireless", "network", "internet" and "wlan". NetworkManager authorizes the write with `org.freedesktop.NetworkManager.enable-disable-wifi`, which allows an active local session without a password. Icon: `network-wireless-symbolic`.
- **Bluetooth:** to turn it on, sets `BluetoothAirplaneMode` on `org.gnome.SettingsDaemon.Rfkill` on the session bus to false, then sets `Powered` true on the default adapter's `org.bluez.Adapter1` object on the system bus when it is still off. To turn it off, sets `BluetoothAirplaneMode` to true and writes nothing else. Both follow `toggleActive` in `js/ui/status/bluetooth.js` (tag 51.2). The default adapter is the highest numbered one (README of gnome-bluetooth 47.2). Kompas compares the numbers, so `hci10` beats `hci9`; gnome-bluetooth compares the object paths as strings. The command is on when that adapter's `Powered` is true and off otherwise, also without an adapter, because one can appear once the block is lifted. It is listed when `BluetoothHasAirplaneMode` is true and BlueZ has listed its objects, and blocked when `BluetoothHardwareAirplaneMode` is. A missing or mistyped property unlists it. The name is "Bluetooth", with the keywords "wireless", "headphones" and "headset". Icon: `bluetooth-active-symbolic`.
- **Airplane mode:** sets `AirplaneMode` on the same Rfkill service, as `js/ui/status/rfkill.js` (tag 51.2) does. It is listed when `HasAirplaneMode` and `ShouldShowAirplaneMode` are true, and blocked when `HardwareAirplaneMode` is: a hardware switch then forces airplane mode on, and the texts say "Turned on by a hardware switch". The name is "Airplane Mode", as the toggle's title is, with the keywords "flight mode", "aeroplane", "offline", "wireless" and "radio". Icon: `airplane-mode-symbolic`.

While airplane mode is on, Bluetooth is off, and turning Bluetooth on writes what it always writes. That lifts the Bluetooth block only, and gnome-settings-daemon reports airplane mode as on only while every rfkill switch is blocked (`engine_get_airplane_mode` in `gsd-rfkill-manager.c`, tag 51.1). So airplane mode then reads off, while the other radios stay blocked.
- **Kompas Preferences:** opens a window instead of switching something, so it has no badge, its description reads "Open", and it needs no OSD (owner decision 2026-12-23). Its keywords are "settings" and "preferences". Enter closes the popup and opens the window through a callback of `extension.ts`. Kompas calls `OpenExtensionPrefs` on `org.gnome.Shell.Extensions` itself, with the arguments `openPreferences()` uses (`openExtensionPrefs` in `js/ui/extensionSystem.js`, tag 51.2), because that method returns nothing and a call can get lost: the service quits about 2 s after its last window closes (`_maybeShutdown` in `js/dbusServices/dbusService.js`, tag 51.2). A call that reaches it then fails with `NoReply` or `UnknownMethod`. Kompas waits at most 2 s until the name has no owner and calls once more, which starts a new service. It logs any other failure, and a second one, by its D-Bus error name (section 4.6). `disable()` cancels the wait. No specification governs the second call: our own design (issue #315). When Kompas's window is open already, the command brings it to the front, as section 10.10 describes. When another extension's window is open, the shell's service refuses a second one. Icon: `preferences-system-symbolic`.

The shell uses libnm and GnomeBluetooth for Wi-Fi and Bluetooth. Kompas calls the services directly: a second `NM.Client` would mirror every NetworkManager object inside the shell process, gnome-bluetooth's README says its library has nothing for application developers, and a missing typelib would keep the extension from loading.

Ground: the source files named above; `data/dbus-interfaces/org.gnome.SettingsDaemon.Rfkill.xml` (GNOME Shell 51.2) and `plugins/rfkill/gsd-rfkill-manager.c` (gnome-settings-daemon 51.1); `org.gnome.SessionManager.xml` (gnome-session 51.0) for `Inhibit`, `Uninhibit` and the flag values; `introspection/org.freedesktop.NetworkManager.xml` and `NMRadioFlags` in `nm-dbus-interface.h` (NetworkManager 1.58.1); the default policy in BlueZ's `bluetooth.conf`, which lets every user call `org.bluez`. No specification governs calling the services directly: our own design.

### 10.3 Web search

Every query that does not fold to nothing (section 5.7) ends with one more row, in a card of its own headed Web (section 5.10) below the other cards: "Search the Web for" and the query in quotation marks. It is one translated sentence as the row's name, with no description, so a long query is cut off at its end. Line breaks in pasted text show as spaces. Its icon is `system-search-symbolic`. Enter opens the search in the default browser. The row comes from a source of its own (`src/sources/web-search.ts`), has the fixed id `web-search`, so no query reaches a log, and is never promoted. Its one action, `search-web`, is labelled Open and is not recorded (section 7.1).

**Never by accident.** Kompas never selects this row for you (owner decision 2026-12-23): when nothing else matches, no row is selected, Enter does nothing, and Down selects the web row. So a typo and Enter send nothing to a search engine. The row does not count as a result for the "No results" label (section 8.1), which then shows between the entry and the row. A late provider result is selected when no row is, or when you have not moved the selection (section 8.1); a web row you chose stays selected. `keepSelection` and `QueryChoice` in `src/lib/selection.ts` hold these rules.

**The address.** GNOME has no setting for a search engine outside its own browser, so Kompas has the key `web-search-url`, a string with `%s` for the query and the default `https://duckduckgo.com/?q=%s`, with a row in the preferences window (section 9.2). A value is used when it holds `%s` exactly once and, with the query filled in, parses as an `http` or `https` address (`src/lib/web-search.ts`, with `GLib.Uri.parse`); otherwise Kompas logs that the setting is invalid, without its value, and uses the schema's default. The trimmed query is encoded with `GLib.Uri.escape_string(query, null, false)`, which escapes everything but unreserved characters.

**Opening it.** After the popup closed, Kompas calls `Gio.AppInfo.launch_default_for_uri_async` with a context from `global.create_app_launch_context(global.get_current_time(), -1)`. A failure is logged by its error domain and code, because the message can hold the address. `disable()` cancels a launch that still runs.

Ground: <https://docs.gtk.org/gio/type_func.AppInfo.launch_default_for_uri_async.html>; <https://docs.gtk.org/glib/type_func.Uri.escape_string.html>; <https://docs.gtk.org/glib/type_func.Uri.parse.html>; `create_app_launch_context` in `js/ui/status/network.js` (tag 51.2); `default-search-engine` is a key of `org.gnome.epiphany` only (epiphany 51.3). No specification governs the row's place, its text, its selection or the setting: our own design.

### 10.4 Not in v0.4.0

- **Terminal and send to phone:** ddterm (`Toggle` on `com.github.amezin.ddterm.Extension`, v64.1.0) and GSConnect (the `shareText`, `shareUri` and `shareFile` actions of each device, v74) both support GNOME Shell 51, but each works only with that extension installed. They wait for a later release; a command for either is listed only while its extension is active.

Ground: the D-Bus interface files of ddterm and GSConnect at those tags. No specification governs the scope: our own design.

### 10.5 Services and their lifetime

Kompas starts no service, except the one that passes on Lock (section 10.8). Caffeine reads no property, so it watches the name `org.gnome.SessionManager` with `Gio.bus_watch_name` and no `AUTO_START` flag, and `destroy()` removes the watch. Wi-Fi and the two Rfkill commands follow a service's properties with `ServiceProxy` (`src/service-proxy.ts`): one `Gio.DBusProxy`, created asynchronously when Kompas is enabled, with `DO_NOT_AUTO_START`, and with `DO_NOT_CONNECT_SIGNALS` because it reads properties only. A proxy and the first report of a watch arrive asynchronously, and a command is not listed until then. A service counts as there while its name has an owner: GDBus flushes the cached properties when the owner goes, and reports a new owner after it loaded them again.

When the proxy arrives, the service starts or stops, or a property changes, the module calls `changed()` if the popup is open, and the command enters or leaves the list by its rank with the selection kept. The helper keeps its signals connected for the module's lifetime, on its own tracker (section 4.3), and the cache serves the wait for the OSD after the popup closed. A write goes through `org.freedesktop.DBus.Properties.Set` with `NO_AUTO_START`, and a refused one is logged by its D-Bus error name (section 4.7).

`destroy()` cancels the creation and pending writes through the helper's own `Gio.Cancellable` and drops the proxy. Each enable builds new modules.

**The shared Rfkill proxy.** Bluetooth and airplane mode read one `Rfkill` (`src/rfkill.ts`), which wraps one `ServiceProxy` and tells each command of a change. `extension.ts` owns it and registers its undo before the commands', so it goes after them. A command's `destroy()` only stops listening, so the two can go in any order.

**BlueZ adapters.** `BluezAdapters` (`src/bluez-adapters.ts`) watches the name `org.bluez` on the system bus, without `AUTO_START`. For each owner it subscribes to `InterfacesAdded`, `InterfacesRemoved` and the adapters' `PropertiesChanged` from that unique name, and then calls `GetManagedObjects` on it, which activates nothing. It keeps each adapter's path and `Powered`, and no name or address. The reply replaces what the signals before it built, on the assumption that the bus delivers one sender's messages in order. When the owner goes, and on `destroy()`, it ends the subscriptions, cancels the listing and drops the adapters. `Gio.DBusObjectManagerClient` also honours `DO_NOT_AUTO_START`, follows the owner and signals in the main context it was made in. It has no call that ends its subscriptions, though, and it keeps a proxy for every device.

**A late adapter.** An rfkill block can take an adapter off the bus. The shell writes `Powered` only on the adapter it has at the click and leaves a later one to BlueZ, whose `AutoEnable` powers it by default. Kompas also writes `Powered` on a default adapter that appears or changes within the 2 seconds of section 10.1, so the switch works with `AutoEnable` off. It writes each adapter once, and only after the unblock was answered. A turn off drops the pending turn on at once. `PowerSwitch` in `src/lib/bluetooth.ts` holds these rules. A `Powered` write that arrives while the block still holds is refused and logged, and BlueZ powers the adapter when the block lifts (`rfkill_event` in `src/rfkill.c`, BlueZ 5.88).

**The caffeine cookie.** gnome-session drops an inhibitor when its caller's bus name goes away, but Kompas calls on the shell's own connection, which outlives `disable()`. So `destroy()` sends `Uninhibit` without waiting for the reply, because the shell refuses a `disable()` that returns a promise. An `Inhibit` call is never cancelled and has no timeout: either one drops the reply and with it the cookie, while the inhibitor stays. A cookie that arrives after `destroy()` is given back at once. Calls run one after another, so a second switch waits for the first reply, and the last wish wins. `Inhibitor` in `src/lib/inhibitor.ts` holds these rules.

A failed `Inhibit` leaves caffeine off. A failed `Uninhibit` leaves it on, because the inhibitor may still exist: Turn off and `destroy()` send the cookie again. A failed call is not repeated by itself. When the session manager leaves the bus, its inhibitors go with it, so Kompas drops the cookie without a call.

**The lock screen.** GNOME disables Kompas while the screen is locked, because `metadata.json` names no `session-modes` and the default is `user` only. So caffeine ends when you lock the screen and stays off after you unlock it (owner decision 2026-12-23). It also ends when the shell disables an extension that was enabled before Kompas, because the shell then disables and enables every later one again.

**Tests.** The harness sets `DBUS_SYSTEM_BUS_ADDRESS` to its throwaway bus, for the shell and for the services that bus activates, so no check reaches the host's NetworkManager or BlueZ. The test extension first compares the ids of the two buses, and runs no other check when they differ. Fakes of the services run on that bus. An invented app handles `https`, so no check starts a browser.

Ground: `_callExtensionDisable`, `_callExtensionDisableWithRebase` and `_extensionSupportsSessionMode` in `js/ui/extensionSystem.js` and `js/ui/sessionMode.js` (tag 51.2); `gsm-inhibitor.c` (gnome-session 51.0) for the bus name; `g_dbus_connection_call` in `gio/gdbusconnection.c` and `DBUS_SYSTEM_BUS_ADDRESS` in `gio/gdbusaddress.c` (GLib 2.90.2); <https://docs.gtk.org/gio/func.bus_watch_name.html>; <https://docs.gtk.org/gio/class.DBusProxy.html> and `gio/gdbusproxy.c` (GLib 2.90.2) for the property cache; `gsm_manager_inhibit` in `gnome-session/gsm-manager.c` (gnome-session 51.0); `gio/gdbusobjectmanagerclient.c` and <https://docs.gtk.org/gio/class.DBusObjectManagerClient.html> (GLib 2.90.2); the D-Bus specification, "org.freedesktop.DBus.ObjectManager"; `plugins/policy.c` (BlueZ 5.88) for `AutoEnable`. No specification governs the module lifetime, the shared proxy, the late adapter or the state after a failed call: our own design.

### 10.6 Answers

A calculation, or a unit or currency conversion, shows its answer as the first row of the list, selected, so Enter pastes it (owner decision 2026-12-23). GNOME Calculator's search provider computes it, so Kompas has no calculator of its own and still connects to nothing. A currency answer uses the rates Calculator last stored. The provider never downloads them, so without stored rates there is no answer until you open Calculator.

**The row.** The answer is 3.75em high and has two lines: the answer in bold at 1.6em and, below it, what you typed, and the icon is Calculator's. The result has the kind `answer`. Its default action is Paste back (section 7.2), and the action list also has Copy, and Open in Calculator with the label Calculator gives it. The three actions are the row's own (`paste-answer`, `copy-answer`, `open-calculator`), and none is recorded, so no calculation reaches the history file. Kompas pastes the text as Calculator writes it, with a real minus sign (U+2212) and "×10⁻²³" for a power of ten.

**When it shows.** Calculator also answers names, because it knows constants and multiplies without a sign: "g" gives 9.80665, "4k" gives 5.522596×10⁻²³ and "k-9" gives −9. A row like that must not push an app off the top. So `asksForAnswer` in `src/lib/answer.ts` takes only these shapes:

- An operator (`+ - − * × / ÷ ^`) with a digit, a closing bracket, `%`, `!` or a superscript on its left. A hyphen between a digit and a word is part of a name, as in "7-zip".
- A digit followed by `!`, a `√`, or a name of two or more letters followed by an opening bracket, such as "sqrt(2)".
- A percentage of a number, such as "15% of 80".
- The whole text is a number, a unit, a word of two or more letters and another unit. Any word will do, because Calculator translates "in" and "to", and it refuses the words it does not know.

Text with a date in digits, a number group that starts with 0 and has a hyphen (a phone number), text that starts with `!` (section 10.7) and text of more than 256 characters are none of these. Any other query leaves Calculator's result in its card, as section 6.3 lists it.

**The source.** `AnswerSource` (`src/sources/answer.ts`) is a source of its own (section 6.4). It takes the provider with the bus name `org.gnome.Calculator.SearchProvider` from the list of section 6.3, so nothing shows when Calculator is missing or turned off in Settings. For a query of these shapes it calls the provider at once, without the 150 ms delay, because one local call replaces a wait you would notice, and the provider source leaves Calculator out. Each keystroke drops the old answer, so Enter never pastes the answer to an earlier text. The answer can still land after the apps and move them down one row. An answer is the result with a non-empty `clipboardText`; the one whose id starts with `open-in-calculator-` gives the last action.

**Percentages.** Calculator does not answer "15% of 80", so Kompas sends "15%*80", and passes the same terms when you copy or open it. The word "of" is translated, and the English one always works. Everything else goes to Calculator as typed, and its own rules apply: in English the comma separates thousands, and in Dutch it is the decimal sign, as is the point.

Ground: `terms_to_equation`, `solve_equation`, `get_result_metas` and `activate_result` in `search-provider/search-provider.vala`, `lib/equation-lexer.vala` for the conversion words and `lib/currency-provider.vala` for the rates (gnome-calculator tag 51.1). No specification governs the row, its place, the shapes, the missing delay or the percentage rewrite: our own design.

### 10.7 Quick links

A quick link has a name, an address and an optional keyword. The preferences window holds them in one list, for a search on a website and for a page you open often (owner decision 2026-12-23). `QuickLinkSource` (`src/sources/quick-links.ts`) is a source of its own (section 6.4), after the commands, and its results have the kind `link`.

**With the prefix.** `!`, a keyword, a space and text, such as "!w lighthouse", show the row "Search Wikipedia for “lighthouse”" first in the Quick Links card (section 5.10). The other sources find nothing for such a query as a rule, so Kompas selects it and Enter sends the text to that site. It works for a link whose address has `%s`. Its id is `link-search`, and its action `search-link` is not recorded.

`!` alone, or with the start of a keyword and no text after it, lists the links whose keyword starts with it in the Quick Links card (section 5.10), sorted by keyword and all of them. A link without a keyword is not among them. These are the rows a search by name gives. A keyword that no link has shows nothing of its own, so the web search row (section 10.3) sends the text on as typed. Case and accents do not matter (section 6.1). The prefix adds rows and filters nothing: every other source still searches the whole text.

**By name.** A link matches on its name by the name tiers of section 6.1 and stands in the Quick Links card, which lists at most 5. The description is the keyword with its `!`, when it has one; the heading already names the kind. Enter opens the address, with nothing in place of `%s`.

**Opening and history.** Open launches the address as section 10.3 does. It is recorded, and the link then shows in the recent list. The result id is `link:` and the first 16 hexadecimal digits of the address's SHA-256 checksum. So a renamed link keeps its history, one with a new address starts again, and neither the name nor the address reaches the history file or a log.

**The setting.** `quick-links` is an array of `(name, keyword, address)`, type `a(sss)`. Its default holds Wikipedia (`w`), GitHub (`gh`) and OpenStreetMap (`osm`). These rules hold, in `src/lib/quick-links.ts`:

- A name is not empty.
- A keyword is empty, or one word without a space or `!` that no other link has, compared without case and accents.
- An address holds `%s` at most once, and no two links share one. With `%s` it is an `http` or `https` address, both with a word filled in and with nothing. Without it, any address that parses with a scheme is accepted, so an app's own links work.

The preferences window has a group for the links, with a row for each and a dialog to add, change or remove one, and it refuses a link that breaks a rule. The window still lists a broken one from another tool, so you can repair it. The shell skips it, keeps the first of two that share a keyword or an address, and logs how many it skipped, never their values.

Ground: `launch_default_for_uri_async` and `escape_string` as in section 10.3; <https://docs.gtk.org/glib/func.compute_checksum_for_string.html>. No specification governs the prefix, the places, the ids or the setting: our own design.

### 10.8 Power commands

Lock Screen, Suspend, Log Out, Restart and Power Off are commands (section 10.1) without a state or a badge. They have the names, icons and keywords of the shell's own search, copied into Kompas's translations. Suspend also gets the keyword "sleep" and a moon as its icon, because the shell's pause icon says little beside a name.

| Command | Call | Listed when | Description |
| --- | --- | --- | --- |
| Lock Screen | `Lock` on `org.gnome.ScreenSaver` | `disable-lock-screen` is false and `org.gnome.Shell.ScreenShield` has an owner | Locks right away |
| Suspend | `Suspend` | `CanSuspend` is not 0 | Suspends without asking |
| Log Out | `Logout(0)` | `disable-log-out` is false | Asks first |
| Restart | `Reboot` | `CanReboot` is not 0 | Asks first |
| Power Off | `Shutdown` | `CanShutdown` is not 0 | Asks first |

All but Lock are methods of `org.gnome.SessionManager` on the session bus, and the two keys are in `org.gnome.desktop.lockdown`. GNOME shows its own dialog for the last three, so Kompas asks nothing itself (owner decision 2026-12-23). That dialog acts by itself when its countdown ends. A user can turn it off with the key `logout-prompt` of `org.gnome.SessionManager`; line 2 then reads "Without asking". The shell hides Log Out for a single local user with one session; Kompas lists it always, because you typed its name.

Kompas does not use the shell's `SystemActions` object, an internal module (section 6.3). The shell has a screen shield, and owns that bus name, only where it can lock, which needs GDM.

**Availability.** The three `Can` calls run in `enable()`, for a hotkey (section 10.10), and each time the popup opens, because a polkit rule can change without a signal. Until a reply arrives a command keeps its last answer, and before the first it is not listed. A failed call unlists it.

**The calls.** Each is asynchronous: `org.gnome.ScreenSaver` is a separate process that calls back into the shell, so a synchronous call would block the loop that has to answer. They have no timeout, because `Reboot` and `Shutdown` reply only after the dialog closes and `Lock` only after the screen locked. A cancelled dialog and a call that `disable()` cancels are not logged. Any other refusal is logged by its D-Bus error name and has no OSD. `Suspend` always reports success, so a failed one shows only in the session manager's log.

**History.** The action of these commands is `run-power`, which is not recorded (section 7.1). So none is promoted, and none shows in the recent list, where opening Kompas and pressing Enter would run it. When you type "sus", Suspend is a result like any other and Enter runs it.

**Tests.** The checks use an invented session manager and screen saver on the harness's own session bus. The screen saver has a service file that could start the real one, so the invented one owns its name before the first check. The session manager has none, and its name is owned during each power check. Before a check runs a power command, it verifies that the invented services own the names, so no check can end, lock or suspend a real session.

Ground: `js/misc/systemActions.js`, `js/misc/loginManager.js`, `js/ui/endSessionDialog.js`, `js/ui/shellDBus.js` and `js/dbusServices/screensaver/screenSaverService.js` (tag 51.2); `gnome-session/org.gnome.SessionManager.xml`, `gsm-manager.c` and `gsm-systemd.c` (gnome-session tag 51.0). No specification governs the second lines, the always listed Log Out or the history rule: our own design.

### 10.9 Snippets

A snippet is a saved piece of text with a name. Kompas pastes it into the window you were in (owner decision 2026-12-24, issue #268). `SnippetSource` (`src/sources/snippets.ts`) is a source of its own after the quick links, and its results have the kind `snippet`.

**Finding one.** A snippet matches on its name by the name tiers of section 6.1 and stands in the Snippets card (section 5.10), which lists at most 5. It has no badge, because the heading names the kind. Its description is the start of its text. `;` alone lists every snippet, and `;` with text those whose name matches the text, all of them, in the Snippets card, as `!` does for quick links. For a query that starts with `;`, the search providers and the file index are not asked, so no snippet name goes to another app. The web search row stays, as for any query.

**Actions.** Enter pastes the text (section 7.2), and Copy only puts it on the clipboard. Both are recorded, so the snippet shows in the recent list. A row shows the first line with content, at most 200 characters, and the preview pane (section 5.9) the first 12 lines, at most 2,000 characters, because the shell lays out a label on its main thread. A result has an optional `previewText` for this, and both pass through `displayName` line by line.

**The setting.** `snippets` is an array of `(id, name, text)`, type `a(sss)`, empty by default. The id is a random UUID (`GLib.uuid_string_random`), so a renamed or changed snippet keeps its history, alias and hotkey. The result id is `snippet:` and that UUID. These rules hold, in `src/lib/snippets.ts`:

- A name is not empty and has one line. Two snippets may share a name.
- A text is not empty and is at most 64 KiB in UTF-8. It is pasted exactly as written, line breaks included.
- An id is not empty, and no two snippets share one.

The preferences window has a group for the snippets, with a row for each and a dialog to add, change or remove one, with Undo, as for quick links (section 10.7). The dialog refuses a snippet that breaks a rule and says why. The shell skips a broken one from another tool and logs how many it skipped. Names and texts never reach a log. The history file (section 8.2) gets the id and, as for every result, what you typed to find it. The settings live in your dconf database in plain text, and the dialog says so: "Do not save passwords here." It also warns that a text that ends in a line break can run a command when you paste it in a terminal.

Kompas cannot expand a code while you type in another app, because an extension has no supported way to read what you type there.

Ground: <https://docs.gtk.org/glib/func.uuid_string_random.html>. No specification governs the prefix, the place, the limits or the setting: our own design.

### 10.10 Aliases and hotkeys

An alias is your own short name for one result. A hotkey runs one result without opening the popup (owner decision 2026-12-24, issue #269). Both work for results whose id stays the same: apps, commands, quick links (`link-search` excepted), snippets and scripts.

**Setting one.** The actions of such a result end with Set Alias… and Set Hotkey…, which are not recorded, so nearly every row now shows the actions button (section 5.2). Each opens Kompas's preferences with a dialog for that result. Ctrl+? in the popup asks the same way for the list of keys, with the kind `keys` and no id (section 9.3). The popup cannot capture the keys itself, because a shortcut that GNOME already uses fires instead of reaching it, while the capture dialog holds such shortcuts back (section 9.2). The call that opens the window (section 10.2) cannot carry a request, so Kompas first writes `(kind, id, name, time)` to the key `prefs-request`, type `(sssx)`. The window handles and empties the key when it opens and on `changed::prefs-request`, presents itself, and ignores a request older than 30 seconds, because the shell opens no window while one of another extension is open. Ctrl+, and the Kompas Preferences command ask for nothing, so they empty the key first. When Kompas's window is open already, the shell activates it with `Main.activateWindow` and makes no call: the host refuses a second call, and the window's `present()` has no activation token, so it stays behind. The shell finds it by its Wayland app id, `org.gnome.Shell.Extensions`, and its title. A group in the preferences lists every alias and hotkey, with change, remove and Undo. Undo never takes back a newer choice. A result with a new alias or hotkey keeps it, and an alias that another result has by now stays there. A hotkey whose keys are in use comes back without them. Quick links follow the same rule: an address in use stays, and a link whose keyword is in use comes back without it.

**Resolving an id.** `Engine.resolve(id)` asks each source's `resolve` (section 6.4), also while the popup is closed. A source that reads its setting in `open()`, as the quick links do, then reads it in `resolve`. The power commands ask what is possible in `enable()` too (section 10.8).

**Aliases.** `aliases` is an array of `(alias, result id, name)`, type `a(sss)`. The name is what the preferences show, also when the app is gone. When the whole query, folded as in section 6.1, equals an alias, the engine resolves the id and removes the result from its normal place. An app or a command then leads the row part, which goes above every other part, and a quick link, a snippet or a script goes in the first part, above an answer (section 5.10). Its badge is the alias, unless it has a badge of its own. The engine keeps that badged copy while the source returns the same object, so the tile or row is not rebuilt (section 6.4). An id that resolves to nothing adds nothing. These rules hold, in `src/lib/aliases.ts`: an alias is 1 to 32 characters, starts with a letter, has no space at either end, and no two are equal after folding. A result has at most one.

**Hotkeys.** Mutter takes the GSettings key's name as the name of a binding and refuses a second one (`meta_prefs_add_keybinding`, `src/core/prefs.c`), so a relocatable schema cannot give each result its own. The schema has ten slots, `kompas-hotkey-1` to `kompas-hotkey-10`, type `as` and empty by default. `hotkeys`, type `a(sss)`, holds `(slot key, result id, name)`; it is written before the slot, and removing a hotkey empties the slot first. `enable()` registers all ten as section 5.4 does for the toggle, and Mutter follows their changes itself. With all ten in use, the dialog says so and saves nothing. The dialog captures keys as section 9.2 does (`src/prefs-capture.ts`) and saves when you press Set or Save. A slot that has keys and no entry counts as free, and it loses them when you save those keys elsewhere.

The modes are `NORMAL` and `OVERVIEW`, so a hotkey does nothing while the popup is open or the screen is locked. It runs the result's default action, as Enter would, and is not recorded, because the history keys a pick by its query. An id that resolves to nothing shows the OSD "This shortcut's result is no longer available". Suspend and Lock Screen act at once, and Log Out, Restart and Power Off show GNOME's dialog as section 10.8 says.

**A hotkey that pastes.** Kompas begins the paste session, hides the overview and sets the clipboard. The keys of the hotkey are still down, and a held Super would join the Ctrl+V, so it waits until the seat state (`global.get_pointer()`) shows no Ctrl, Shift, Alt or Super, for at most 1 second, and then runs section 7.2 from step 4. It also waits for the overview to close, whose grab keeps the keys from the window until the animation ends. Right before each key press, `Main.actionMode` must be `NORMAL`; releases are always sent. When the wait runs out or the mode differs, it ends the session and shows the fallback message. Opening the popup, another hotkey and `disable()` cancel the wait.

**Clashes.** The conflict check of section 9.2 runs in the hotkey dialog, which shows a clash and saves only when you press Save. Both this dialog and the toggle's refuse a combination that the toggle or another slot holds. The log check of section 5.4 covers the slots too.

Ground: `addKeybinding` and `removeKeybinding` in `js/ui/windowManager.js`, `openPreferences` in `js/extensions/extension.js` and `js/dbusServices/extensions/extensionsService.js` (GNOME Shell 51.2); `process_event` in `src/core/keybindings.c` (Mutter 51.2). For the paste: `_syncGrab` in `js/ui/overview.js` and `shell_global_get_pointer` in `src/shell-global.c` (GNOME Shell 51.2); `src/core/events.c` and `query_state` in `src/backends/native/meta-seat-impl.c` (Mutter 51.2). No specification governs the ten slots, the alias rules, the place of an alias, the 30 seconds or the 1 second: our own design.

### 10.11 Clipboard history

GNOME keeps no clipboard history. With the setting `clipboard-history` on, Kompas keeps the last 50 texts and images you copied, in memory only (owner decisions 2026-12-23 and 2026-12-24, issue #224). The setting is off by default, and while it is off Kompas connects nothing and keeps nothing.

**What is kept.** `ClipboardWatcher` (`src/clipboard-watcher.ts`) follows `owner-changed` of `global.display.get_selection()` for the `CLIPBOARD` selection. It looks at the offered types (`get_mimetypes`) and drops the copy when:

- it offers `x-kde-passwordManagerHint`, whatever its value. KeePassXC, Firefox and Chromium add that type to a secret, and no freedesktop specification defines one;
- the app of the focus window is in `clipboard-skip-apps` (`as`, desktop ids, empty by default). A selection does not say which app owns it, so this is a best guess, and the preferences say so;
- recording is paused;
- it is Kompas putting a history item or a snippet on the clipboard. `St.Clipboard` emits the signal inside the call, so `src/clipboard.ts`, the one module that writes, sets a mark around those writes. Other text that Kompas copies is kept like any copy;
- it is Mutter's own copy for an app that quit, which has lost the secret mark. Mutter sets that `Meta.SelectionSourceMemory` while it handles the null owner (`owner_changed_cb`, `src/core/meta-clipboard-manager.c`). So a null owner sets a flag that an idle callback clears, and a memory source is dropped only while the flag is set. A screenshot, also a memory source, is kept.

Otherwise Kompas reads one type, the first offered of `text/plain;charset=utf-8`, `UTF8_STRING`, `text/plain` and `image/png`. Apps that copy an image offer PNG, and one image type keeps the checks simple.

**Reading.** The handler calls `Meta.Selection.transfer_async` before it returns, because the call reads whatever is on the clipboard at that moment, and a later one could get a newer secret after an older check. It reads into memory with a limit of one byte over the maximum, where it stops without an error; a longer item is dropped. `St.Clipboard.get_content` has no limit and cannot be cancelled. The maximum is 1 MiB for a text and 10 MiB for an image. A new copy, 5 seconds and `disable()` each cancel a read, and nothing waits for a cancelled one, because an X11 app that hangs never ends it. Its result is ignored if it still comes. A text that is empty, only spaces, not UTF-8 or holds a NUL byte (`St.Clipboard` would cut it off there) is dropped, and so is an image whose PNG header is invalid or gives more than 50 million pixels.

`ClipboardHistory` (`src/lib/clipboard-history.ts`) is a plain module. It keeps the newest first, at most 50 items and 100 MiB together, and drops the oldest. A copy equal to an item moves that item to the top. An item holds strings, numbers and the PNG's `GLib.Bytes`, never an actor or a texture.

**Lifetime.** GNOME disables Kompas while the screen is locked, and enables the same `Extension` object after it (`js/ui/extensionSystem.js`). The history survives that (owner decision 2026-12-24), as the one exception to section 4.1. `disable()` disconnects the watcher and cancels every read, so nothing runs, but the object keeps the items and the pause. `disable()` clears both when Kompas itself is being turned off: when `org.gnome.shell` no longer has its uuid in `enabled-extensions`, has it in `disabled-extensions`, or has `disable-user-extensions` on. Those keys have already changed when `disable()` runs. Turning the setting off clears both at once, or at the next `enable()` when Kompas was disabled at the time. Clearing the history alone keeps the pause.

**Privacy.** An app that does not mark a password gives Kompas no way to tell, and the preferences say this beside the switch, in a group with the switch and the apps to skip. Items never reach a log, the pick history or a normal search, and they reach the disk only when you choose Save as Snippet. The system may still write memory to swap. `metadata.json` says that Kompas can keep a clipboard history, as the review guidelines ask. The preferences group lists each app to skip with a remove button and Undo, adds one from a searchable dialog of the installed apps, and lists an app that is gone by its id.

**Known limits.** An X11 app that sends a very large item in parts makes Mutter hold all of it, whatever Kompas's limit is (`src/x11/meta-x11-selection-input-stream.c`). Turning Kompas off while the screen is locked runs no code of Kompas, so the items stay until you log out or turn it on again.

Ground: `meta_selection_transfer_async` in `src/core/meta-selection.c` (Mutter 51.2) and `src/st/st-clipboard.c` (GNOME Shell 51.2); `src/gui/Clipboard.cpp` (KeePassXC 2.7.10), `widget/gtk/nsClipboard.cpp` (Firefox 159.0) and `ui/base/clipboard/clipboard_ozone.cc` (Chromium 159.0.8154.115). No specification governs the limits or the rules: our own design.

### 10.12 The clipboard view

Clipboard History is a command (section 10.1), listed only while the setting is on. It opens a view of its own in the popup, where typing searches what you copied (owner decision 2026-12-24).

**Two engines.** The view has a second `CombinedSource` that holds only the history source, which puts every match in one card without a heading, so no cut applies to it. No web search row, provider or empty state is part of it, so what you type there leaves Kompas nowhere. A small `Engine` wrapper switches between the normal engine and that of the view shown, and the popup knows only the wrapper. Every view of its own, this one and that of section 10.13, gives the wrapper its engine, its hint and what its status line says. Closing the popup returns to the normal view.

**Opening it.** The popup runs the command's action `show-history` itself, as it does for the preview (section 5.9): it stays open, keeps the paste session and empties the entry, whose hint becomes "Search clipboard history". A hotkey opens the popup in the view. Escape returns to the normal search, with or without text, and so does a new press of Backspace in an entry that is already empty. A repeated key of a held Backspace does not count. In an item's action list, both keys do what they do elsewhere (section 7.1).

**Rows.** They stand in one card without a heading, because the entry's hint names the view. A text's row shows its first line with content, and an image's "Image, 1920 × 1080" beside its thumbnail, with the time since the copy as its description, in the words of the shell's `formatTimeSpan`. The limits on shown text are those of section 10.9. Typing keeps the texts that contain every word. A text is folded once, when it is added, and only its first 10,000 characters are searched, so a keystroke stays fast. An image matches when every word is part of "image" in the shell's language or in English. Without items the view says "Clipboard history is empty".

Thumbnails are decoded from memory for the rows on screen, one at a time and in a thread, as in section 5.9. The view drops them when it closes. The pane decodes its larger one when it shows the item. An image that cannot be decoded keeps its icon, is logged by id and is not tried again.

| Action | What it does |
| --- | --- |
| `paste-clip` (default) | Puts the item on the clipboard and pastes it (section 7.2). An image in a terminal is only copied, with the fallback message |
| `copy-clip` | Puts it on the clipboard |
| `save-snippet` | For a text within the limit of section 10.9: adds a snippet named after its first line, closes the popup and shows the OSD "Saved as snippet, in plain text". A settings write that fails shows "Could not save the snippet" |
| `remove-clip` | Removes the item; the popup runs it and stays in the view |

Pasting or copying an item moves it to the top. None of these is recorded, because the history file would then hold what you typed, which can be part of a secret. An item's id is `clip:` and a counter.

**Leaving nothing behind.** A closed popup keeps its rows until the next search. Closing from this view, clearing the history and turning the setting off therefore destroy the view's rows and empty the pane at once.

**Two more commands** are listed while the setting is on. Clear Clipboard History has the action `clear-clips`, which is not recorded, so it never stands in the recent list, where Enter would run it by accident. It shows the OSD "Clipboard history cleared". Pause Clipboard History is a switch with the badge On while paused, and shows an OSD as caffeine does (section 10.1). A pause lasts until you end it or log out.

Ground: no specification governs the view, its keys, the actions or the commands: our own design.

### 10.13 Scripts

A script is a text file of your own that Kompas runs as a command (owner decisions 2027-01-01 and 2027-01-02, issue #306). `ScriptSource` (`src/sources/scripts.ts`) is a source of its own after the snippets, and its results have the kind `script`.

**Where they live.** Every file in `~/.config/kompas/scripts` (`GLib.get_user_config_dir()`) that you may execute (`access::can-execute`) is listed. A symbolic link counts as the file it points to, under the link's name. Subfolders, names that start with a dot and names that end with `~` are skipped. Of more than 200 files, the first 200 by name are read. Kompas reads the folder asynchronously when the popup opens, and a file again only when its inode, size, modification time or change time differs. What it shows can therefore be out of date, and what it runs is checked again (section 10.15). Only regular files are opened. Type, owner and mode are checked again on the open stream (`g_file_input_stream_query_info`), and at most 64 KiB and one byte are read, so a file that is swapped in between cannot fill the shell's memory. A pipe swapped in at that moment can hold one GIO thread, never the shell's main loop.

**What a script says about itself.** The first 50 lines can hold settings in comments that start with `#`, `//` or `--`:

| Setting | Meaning |
| --- | --- |
| `kompas.title: Add to Groceries` | the name, or else the file name |
| `kompas.description: Adds a line to the list` | the description in the row |
| `kompas.keywords: shopping;food` | keywords, as for an app |
| `kompas.text: What to add` | it asks for text, with this hint |
| `kompas.output: message` | it shows one line of its output |

A title, a description and a hint pass through `displayName`, which also drops invisible format characters here, and are cut at 80, 200 and 80 characters. An unknown setting is ignored. Two scripts may share a title, and then the file name takes the place of the description.

**Finding one.** An approved script matches on its title, keywords and file name by section 6.1. It stands in the Scripts card, after Snippets, which lists at most 5. The heading and every script row have the icon `utilities-terminal-symbolic`, which no setting changes, so with the heading a script titled "Lock Screen" does not pass for the command. A script that you have not approved (section 10.14) matches on its file name only. Its row shows that name and "Needs approval", and none of its own settings, because nobody has looked at them yet. A file that cannot be approved is listed in the preferences window only.

**Running one.** Enter or a click runs an approved script, and for one that needs approval it opens the approval dialog. A script that asks for text first replaces the results with a view of its own, as the clipboard view does (section 10.12): the entry is empty and shows the hint, and the one row says what Enter will do, with the title and the typed text. Enter on empty text does nothing. Escape goes back to the results. Kompas never fills it in, from the clipboard or from your query. The actions of an approved script are Run, Set Alias… and Set Hotkey…, and those of one that needs approval only Approve…. Neither offers Show Preview.

**The text** is one line of at most 4 KiB in UTF-8. A line break or another control character becomes a space, a Windows line break one, and the marks that change direction (`Bidi_Control`) go. The row shows that text with each other format character (`\p{Cf}`) as its code point, such as ⟨U+200B⟩, except the two zero-width joiners. The script gets the text without these code points. The row cuts a text that is wider than it at the end, so of a long text you see the start only. In this view the entry holds 4,097 characters (section 5.6), so a paste that it cuts is still over the limit. The status line then says that the text is too long, and Enter does nothing. A script whose hint is empty gets "Type the text". The popup runs the script row's Run itself and stays open, as for the clipboard view. A hotkey resolves while the popup is closed, so its run reads the file, and opens the view when the file asks for text.

Nothing else runs a script: no search, no typing and no language mode (section 11). A script can have an alias and a hotkey (section 10.10), and its result id is `script:` and the file name. `resolve` (section 10.10) answers for each name in the `scripts` setting, with the title once the folder is read, so a hotkey works before the popup was ever open. The run itself reads and checks the file. A hotkey of a script that asks for text opens the popup in that view. The file is read first, and if by then you have opened the popup and typed or started composing a word, the view does not open and a message says "The script did not ask for text, because you are typing". An open popup with an empty entry switches to the view. A hotkey of a script that needs approval shows the message "This script needs approval in Kompas Preferences" and runs nothing, and one of a script that you may no longer execute shows "This script is not executable".

**Privacy.** A run is not recorded: the history keys a pick by what you typed, which could be the script's text, and an unrecorded result also stays out of the recent list. The log never gets a script's title, file name, text or output. `loggableId` shortens a script's id to `script`.

Ground: <https://docs.gtk.org/glib/func.get_user_config_dir.html>. No specification governs the folder, the settings, the limits or the view: our own design. Raycast reads settings from comments at the top of a script too (<https://github.com/raycast/script-commands>).

### 10.14 Approving a script

Kompas runs a script only after you have seen its text and approved it, and asks again when the file changes (owner decision 2027-01-01, issue #306).

**What it protects against.** A file can arrive in the folder, or change there, through a sync folder, a download or a `git pull`. Approval stops such a file from running unseen. It does not stop a program that already runs as you, a sandboxed app with access to your home folder included: that program can change Kompas's settings, or Kompas itself. It covers the one file, and neither the programs the script calls nor the files it reads. The preferences window says both in plain words.

**The setting.** `scripts` is an array of `(file name, SHA-256)`, type `a(ss)`, empty by default, with one entry for each file name. A script is approved when the checksum of its bytes equals the entry. Going back to an older version therefore asks again.

**The window.** The preferences have a Scripts group with a button that makes and opens the folder, and a row for each file with its state: approved, new, changed since you approved it, or the reason why it cannot run. An approval whose file is missing or not executable has a row too, which says so and offers Remove Approval, because no other place shows it. The dialog of a file shows:

- its text, in a read-only monospace `Gtk.TextView`, wrapped, with the number of lines and a caret, so a screen reader can read it line by line;
- the number of each stored line, in a gutter outside the text (`Gtk.TextView.set_gutter`), so nothing in the script can look like one. Only the first visual line of a stored line has a number, and the lines it wraps into stand in from it, so the rest of a long comment does not pass for a command;
- each character of `\p{Cc}` (line feed and tab excepted), `\p{Cf}`, `\p{Zl}`, `\p{Zp}` or `\p{Default_Ignorable_Code_Point}` as its code point in a visible mark, so none hides or reorders text;
- the fifth and each later combining mark (`\p{M}`) of a run as its code point too, also in a file name, because a long run draws over the lines above it;
- a warning when it holds right-to-left letters, which can show in another order than they are stored (UAX #9);
- each other character of `\p{P}`, `\p{S}` or `\p{Zs}` outside ASCII, and the few letters that look like a quote or a bar, in the same mark but as it is, because a full-width number sign starts no comment and a curly quote quotes nothing. Emoji have no mark;
- a warning when one word mixes Latin letters with those of another alphabet, or has a mathematical or full-width letter, which can look like another word (<https://www.unicode.org/reports/tr39/>). Scripts that run on without spaces, such as Japanese, give none beside a Latin word. A whole word in another alphabet gives none either, so it can still pass for a Latin one;
- a warning when its first two lines set an encoding other than UTF-8 or ASCII, as Python reads it (<https://peps.python.org/pep-0263/>): with `unicode_escape` a comment can hold a line break, and run what follows;
- what it asks for and shows, from its settings;
- Cancel, which has the focus, and Approve, which works once the view's visible area has held the last character.

The checksum is that of the bytes the dialog shows, read once. There is no "approve all". Approving needs a press of the button: neither Enter as the dialog opens nor a hotkey approves anything. An approved script's row can take the approval back. Approving again shows the whole new text and not what changed, because Kompas keeps only the checksum. From the popup, the dialog opens through `prefs-request` with the kind `script` (section 10.10).

The shell cannot look into the preferences process, so the headless harness builds this group in a Gtk client of its own (`tests/shell/kompas-scripts-client.js`), which the checks drive with real keys.

**What cannot be approved.** A file is refused, with the reason, when:

- it is larger than 64 KiB, is not UTF-8 or holds a NUL character, so a compiled program is refused (owner decision 2027-01-02). You can start one from a small script, and approving that script does not cover the program;
- it does not start with `#!`, because the kernel could not start it;
- its name has a control or direction character or is not UTF-8;
- another user owns it, or any user may write to it or to the folder.

Ground: <https://docs.gtk.org/glib/struct.Checksum.html>; `gtk_text_view_set_gutter` and `gtk_text_view_value_changed` in `gtk/gtktextview.c` (GTK 4.24.2), which draws the view again on a scroll but not the gutter; `pango_layout_set_indent` for the negative indent; execve(2) for `#!`; <https://docs.flatpak.org/en/latest/sandbox-permissions.html> for home access. No specification governs approval: our own design.

### 10.15 Running a script

**The copy.** A file can change between a check and a run, and you can take its execute permission away. A file that you may not execute does not run. Kompas reads the script once, compares the checksum of those bytes with the approval, writes them to a new folder `kompas/<random id>` under `$XDG_RUNTIME_DIR` that only you can open, closes the file with mode 0700, and runs that copy. It is called `script`, with the original's extension when that is 1 to 10 ASCII letters or digits. A script's own path (`$0`) is that of the copy, so it finds files next to the original only by their full path (owner decision 2027-01-02).

**A service of its own.** A plain child process would stay in GNOME Shell's control group. The shell's unit has `OOMPolicy=stop` by default, so one script that the kernel kills for its memory could end the session. Kompas starts each run with `systemd-run --user --quiet`, as a transient service in `app.slice`, and runs nothing when that fails. The unit is named `kompas-script-<16 hexadecimal digits of the file name's SHA-256>-<the folder's random id>`, with the fixed description "Kompas script", because names and descriptions reach the journal. Its properties:

| Property | Ground |
| --- | --- |
| `Type=exec` | a script that cannot start is reported |
| `CollectMode=inactive-or-failed` | a failed run leaves no unit behind |
| `TasksMax=4096`, `OOMPolicy=kill`, `OOMScoreAdjust=200` | a runaway script harms itself before the session |
| `IgnoreSIGPIPE=no` | pipes in a script end as in a terminal |
| `PartOf=graphical-session.target` | a script that still runs stops at logout |
| `ExecStopPost=/usr/bin/rm -rf -- <the copy's folder>` | the copy goes when the run ends, also after a failed start |

systemd cannot start `ExecStopPost=` in a unit that is at its task limit, as after a fork bomb (section 13.4). Kompas then removes the copy of a run with output when `systemd-run` fails, and `enable()` any other.

The service gets the environment of the user manager, and your home folder as its working folder. Its standard input is empty. Kompas starts `systemd-run` with its own error output silenced, or it would go to the journal.

**The text** is the script's first argument, `$1` (owner decision 2027-01-02). It goes after `--` with `--expand-environment=no`, so no shell and no systemd syntax reads it. Other users of the computer can see it while the script runs (proc(5)), and when the program that runs the script crashes, systemd-coredump(8) puts it in the journal.

**A script that only runs** has `StandardOutput=null`, `StandardError=null`, `KillMode=process`, so an app that it starts stays open, and `RuntimeMaxSec=` of 24 hours as a backstop. What it leaves running is outside both limits, as if you had started it yourself.

A script that only runs keeps the user manager's time between the stop signal and the kill (`DefaultTimeoutStopSec=`). It is stopped at logout or after 24 hours, when it may have a file to finish writing, and your other services get the same time.

**A script that shows output** runs with `--wait --pipe`, `KillMode=control-group`, `RuntimeMaxSec=30` and `TimeoutStopSec=5`, so one that ignores the stop signal is killed 5 seconds after it. Kompas reads its output in parts and stops the unit past 64 KiB; `communicate_async` would keep all of it in the shell's memory. Error output is thrown away. The first line with content, cleaned as in section 10.13 and cut at 200 characters, shows as a notification with the script's title. The shell's OSD goes away after 1.5 s, too soon to read a line. The notification comes from a source named Kompas, so output that imitates a system message shows where it is from. You asked for it, so it shows also over a full screen app (`forFeedback`) and in Do Not Disturb. The default policy would hold it back there and keep it in the list, so the source has a policy of its own, a subclass of the abstract `NotificationPolicy`, whose `showBanners` is true. It is transient, so it is not kept. Markup shows as text, and the shell makes a web address in it a link, which opens only when you click it. A nonzero exit, a passed limit and a failed start show "The script failed" without output, and a script without output shows nothing.

**One at a time.** Kompas marks a script as starting before its first `await`, asks systemd for units of it that are active, activating, reloading or deactivating (`ListUnitsByPatterns`), and shows "This script is still running" when it finds a mark or a unit. That also holds after a screen lock. The mark goes when `systemd-run` returns. At most four scripts that show output run at once, marks included.

**`disable()`** cancels the one `Gio.Cancellable` that covers a run from the first read to the start. Kompas checks it after every `await` and right before it starts `systemd-run`, so nothing starts after it. It stops the units whose output Kompas waits for (`StopUnit`, sent without that cancellable), ends their `systemd-run` and destroys the notification source. A script that only runs goes on, also past a screen lock (owner decision 2027-01-01). It is a program of yours in a service of its own, and nothing of Kompas waits for it. A unit that systemd had not started yet when the stop came ends after 35 s at most. Kompas removes a copy itself when no unit was made for it. `enable()` removes copies more than a minute old that have no running unit.

Ground: systemd-run(1), systemd.exec(5), systemd.service(5), systemd.kill(5) and systemd-user.conf(5); `org.freedesktop.systemd1(5)` for the two D-Bus calls; `gio/gsubprocess.c` (GLib 2.90.2) for `communicate_async`; `js/ui/osdWindow.js` and `js/ui/messageTray.js` (tag 51.2). The shell's unit and these properties were tried on systemd 262, and section 13.4 tries the properties again. No specification governs the limits: our own design.

### 10.16 Typed addresses and paths

An address or a path that you type opens with Enter, in your browser or in the app for the file (issue #310). Kompas connects to nothing itself. Checking a path under an automounted folder, such as `/net`, can mount it, and that can make the kernel contact the host that the path names (<https://docs.kernel.org/filesystems/autofs.html>). `TypedSource` (`src/sources/typed.ts`) is a source of its own, and the rules for the text are in `src/lib/typed.ts`. The text is trimmed. Text with a control or formatting character (`\p{Cc}`, `\p{Cf}`), and an address with white space or a backslash, gives no row. A path may hold the two zero-width joiners, which Persian words and emoji use in file names.

| You type | It opens | Position (section 6.4) |
| --- | --- | --- |
| `http://` or `https://` and any host, IPv6 in brackets too | That address | `first` |
| `localhost` or an IPv4 address | The same, with `http://` | `offered` |
| A host such as `example.org` | The same, with `https://` | `offered` |
| `/` or `~/` and a path that exists | The file or folder | `first` |

**A host** may have a port and a path behind it. Without a scheme it is lowercased, its port is split off, and it counts when `Soup.tld_get_base_domain` finds a domain in it, so its ending is a public one, or when it is a public suffix with a dot, such as `gov.uk`. An address with a user name or password (`name@host`), or with `%` in its host, is refused, because it can look like another site. A host with any character outside ASCII shows and opens in its ASCII form, so you see a letter that only looks like a Latin one. No other scheme gives a row.

**In the Web card** the row stands above the web search (section 10.3), so no app or file loses its place to it. It is selected for you when nothing stands above it. Endings that files have too (`md`, `sh`, `py`, `rs`, `pl`, `so`, `cc`, `app`, `run`, `zip`, `mov`, `ml`, `mk`, `ps` and `pm`) wait for Down: `notes.md` is more often a file.

**A path** is checked with `query_info_async`, never with a blocking call, because it can lie on a network folder that does not answer. Cancelling does not free the thread of such a call, so at most two checks run at once. A path in the folder of one being checked, that folder itself, or one below it waits for that check, so typing on or deleting letters in a folder that hangs takes one place and the other stays free. A folder further up does not wait: a hung `/mnt/nas/x` holds back neither `/`, `/mnt` nor `~/`. A hung entry directly in `/` holds back itself and the paths in it. A newer text takes the place of one that waits, and an answer for an older text is dropped. The row comes when the answer is there, and a path that does not exist gives none. Its name is the path as typed and its icon that of the file's type.

**Opening a path.** Enter opens a folder in Files and a file in the default app for its type. Kompas starts no file itself, but the default app can: Wine runs an `.exe`, and a software center installs from a `.flatpakref`. So for a file that is a program, a script, a library of Java classes, a disk image, a package or a desktop file, Enter runs Show in Files, and Open stands second. `src/lib/program-types.ts` lists the types by name, because the shared MIME database makes harmless types such as JSON a subclass of a program. A file without a default app counts as one of them. When Show in Files fails for such a file, Kompas opens its folder, where section 7.1 would open the file.

**Actions.** An address has Open and Copy. A path has Open, Show in Files and Copy Path, which do what section 7.1 says. They are actions of their own (`open-typed`, `copy-typed`, `show-typed`), so none is recorded, and the ids are `typed-address` and `typed-path`, so no text reaches the log. There is no alias or hotkey for them. When opening fails, the OSD says "Could not open" without the text, and the log gets the error's domain and code. `disable()` cancels the checks and the launch and drops late answers.

Ground: `launch_default_for_uri_async` as in section 10.3; `soup_tld_get_base_domain` in `libsoup/soup-tld.c` (libsoup 3.8.2) and `psl_latest` in `src/psl.c` (libpsl 0.23.1), which reads the public suffix list on this computer and no network; `g_hostname_to_ascii` in `glib/ghostutils.c` and `g_file_query_info_async` in `gio/gfile.c` (GLib 2.90.2). The run dialog (`js/ui/runDialog.js`, tag 51.2) opens a path too, with blocking calls. No specification governs the forms, the places, the endings, the types or the two checks: our own design.

### 10.17 Do Not Disturb and Night Light

Two commands with a state (section 10.1), each the twin of a tile in the quick settings (issue #311).

| Command | On is | Listed when | Icon |
| --- | --- | --- | --- |
| Do Not Disturb | `show-banners` of `org.gnome.desktop.notifications` is false | Always | `notifications-disabled-symbolic` |
| Night Light | `night-light-enabled` of `org.gnome.settings-daemon.plugins.color` is true | `night-light-supported` of `global.backend.get_monitor_manager()` is true | `night-light-symbolic` |

Kompas writes that one key, as the tiles do, and shows the OSD of section 10.1. Night Light can be on without a warmer screen: by day, or while Settings shows it as disabled until tomorrow. The badge then says On, as the tile does. A key that an administrator locked (`is_writable()` is false) leaves the command out, and so does a schema that is not installed: `Gio.SettingsSchemaSource` is asked first, because opening a missing schema throws.

The names are those of the tiles. Do Not Disturb has the keywords "notifications", "banners", "silence", "mute", "focus" and "dnd", and Night Light "blue light", "warm colors", "color temperature" and "eyes". The open list follows both keys, their locks and `night-light-supported`.

Ground: `js/ui/status/doNotDisturb.js` and `js/ui/status/nightLight.js` (tag 51.2); `src/backends/meta-monitor-manager.c` (Mutter 51.2). Leaving out a locked key is our own design. No specification governs the keywords: our own design.

### 10.18 Take a Screenshot

A command without a state that opens GNOME Shell's screenshot view, as "Take a Screenshot" in the overview does (issue #336). `src/commands/screenshot.ts` holds it. Its id is `command:screenshot` and its action Open, so the history records it (section 8.2), and it takes an alias and a hotkey (section 10.10).

**Name and keywords** are GNOME's: the name with the context `search-result`, the keyword string and the icon `record-screen-symbolic`. Kompas reads the two strings in the `gnome-shell` text domain, so they have GNOME's translations and are not in Kompas's catalog. The English ones match in every language.

**Opening.** Kompas calls `showScreenshotUI()`, which the screenshot key calls too. The system action `open-screenshot-ui` is not used: `activateScreenshotUI` only waits for the overview's `hidden` signal, so with the overview closed the view would open much later.

**The popup is not in the picture.** `ScreenshotUI.open()` takes the picture before it shows the view: `screenshot_stage_to_content` paints the stage anew, inside that call, with `clutter_stage_paint_to_content`. A hidden actor is not painted, and the popup is hidden before an action runs (section 5.5), so Kompas waits for no frame and no signal.

**Over the overview** Kompas waits for `hidden`, as GNOME's action does, so the picture shows the desktop. The wait ends when the signal comes, when you open the popup again, which would otherwise be in the picture, and in `disable()`.

**Listed** while `Main.screenshotUI` exists. GNOME binds the screenshot key in every mode but the login screen, and Kompas runs only in a user session (section 4.1). The lockdown key `disable-save-to-disk` leaves the view in place, so it leaves the command too.

Ground: `activateScreenshotUI` and the entry `open-screenshot-ui` in `js/misc/systemActions.js`, `showScreenshotUI`, `ScreenshotUI.open()` and its keybindings in `js/ui/screenshot.js`, `_hideDone` in `js/ui/overview.js`, and `grab_screenshot_content` in `src/shell-screenshot.c` (tag 51.2); `clutter/clutter/clutter-stage.c` (Mutter 51.2). No specification governs ending the wait when the popup opens: our own design.

## 11. Language mode

Language mode lets you type a sentence and have a local model pick one of Kompas's own commands. It runs against Ollama on localhost, is off by default and arrives after v0.4.0. It confirms before it acts. It chooses only from the command modules in section 10 and cannot run an arbitrary command or shell string, nor a script of yours (section 10.13). It sends nothing off the machine, consistent with the non-goals in section 1.3.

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

`make deps` installs the packages with `npm ci` into a named volume mounted at `node_modules` (`kompas-node-modules` by default, `VOLUME=` to change it) and skips the install when nothing changed. After a successful install it writes a stamp file in that volume with the SHA-256 of `package-lock.json` and the Node version of the image. The next run compares the stamp with the current values and skips `npm ci` on a match. The stamp is removed before an install starts and written only after it succeeds, so an interrupted install runs again. Two worktrees that share a volume reinstall whenever their lockfiles differ. A failed install prints its error and runs once more, because the registry resets a download now and then. CI starts with no volume, so it always installs from a clean state. The stamp sits next to npm's hidden lockfile (`node_modules/.package-lock.json`), which npm writes after every install ([npm docs](https://docs.npmjs.com/cli/v10/configuring-npm/package-lock-json#hidden-lockfiles)). A stamp of our own also covers an install that stopped half way and a Node upgrade.

Any of the packages could turn hostile, and a package runs code when it installs, builds or checks. So each run of the container gets no more than it needs. The install has a network and sees only `package.json` and `package-lock.json`. Every other run has no network. `check` reads the checkout and can't write to it, `build` can write to `dist/` alone, and `format` can write to the checkout, where `git diff` shows what it did, and never to `.git`, where a hook would run on your computer at the next commit. `make pack` runs on your computer and puts the names in `dist/` on a command line, so `scripts/check-dist.fish` first refuses a link and any name with other characters than letters, digits, dot, underscore and hyphen. The `node_modules` volume stays writable, because the tools keep their caches there. The code that `build` makes is still code you run: this limits what a package reaches on the computer that builds Kompas, and the pinned lock file and the review of each update cover the rest.

Ground: `subprojects/extensions-tool/src/command-install.c` and `js/ui/extensionSystem.js` (tag 51.2). No specification governs the container: our own design.

## 13. Testing

### 13.1 Unit tests

Vitest covers the code with no GNOME imports: app matching, ranking, history decay, query merging, the engine's rules for opening, closing and changing sources and the error containment of section 4.7, both run against fake sources (sections 3.3 and 6.4), the parts and cards of the list and which rows keep their actors (sections 5.10 and 6.4), how many icons fit a line and the arrow keys along them (section 5.12), the choice of the monitor (section 5.3), the actions of a desktop file that are listed and found (section 7.5), the actions each result offers and the action list keys (section 7.1), the web search address and the rows Kompas selects (sections 8.1 and 10.3), the matching, order, badge and description of a command and the wait for its OSD (section 10.1), the calls of the caffeine inhibitor (section 10.5), the colour scheme values and the failing write of dark style and the states of Wi-Fi, Bluetooth and airplane mode (section 10.2), the choice of the default adapter and the writes that switch Bluetooth (section 10.5), the "No results" rule with pending, answered and failed providers, a late result and the empty query (section 8.1), the paste steps, the terminal rule and the paste fallbacks (section 7.2), and for the preferences window the capture rules, the clash labels, the reading of the `ListExtensions()` reply and a set that fails (section 9.2).

### 13.2 Headless shell harness

A test runs `gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800` under `dbus-run-session` with its own `HOME` and `XDG_*` folders, away from the developer's session. A test extension drives Kompas.

The checks are in `tests/shell/kompas-test@local/`, one file per topic, each exporting `[name, function]` pairs that `extension.js` runs in file order. Each function's opening comment cites its section here, and `scripts/checks/shell-checks.fish` fails when two checks share a name or one lacks that comment. No specification governs this layout: our own design.

Every check sets up and restores its state and waits with a time limit, never a fixed sleep. Input comes from virtual devices made with `Clutter.Seat.create_virtual_device`, as the on-screen keyboard in `js/ui/keyboard.js` (tag 51.2) does. Rules of the harness:

- **Providers:** invented providers have their `.ini` files in a throwaway system data folder first in `XDG_DATA_DIRS`. The invented Files provider takes the object path of the host's Nautilus provider and shadows it (section 6.3), and the host's other providers are listed in `org.gnome.desktop.search-providers disabled`, so no host app starts. A fake `org.freedesktop.FileManager1` runs on the throwaway bus.
- **Command services:** fakes run on the throwaway bus (`fake-service.js`).
- **Preferences window:** the harness has no session manager to pass the compositor's display to D-Bus activation, so each `OpenExtensionPrefs` check passes `WAYLAND_DISPLAY` with `UpdateActivationEnvironment` first.
- **Scripts (section 10.15):** a `systemd-run` stand-in on the `PATH` records Kompas's calls and fails others, such as `ptyxis-agent`'s (`agent/ptyxis-run-context.c`, Ptyxis tag 50.1). A fake `org.freedesktop.systemd1` serves the bus. Checks run only in this throwaway setup.
- **Web search:** an invented app, the default for `http` and `https` before the shell starts, records each address, and another each file (section 10.16).
- **Right to left:** a check sets the text direction on Kompas's popup root only, because `clutter_actor_set_text_direction` reaches every child and a new child takes its parent's (`clutter/clutter/clutter-actor.c`, Mutter 51.2). The shell reads its default once at startup (`clutter_get_text_direction` in `clutter/clutter/clutter-context.c`); `--rtl` sets it (`rtl-checks.js`).
- **Failing code:** a check that makes an apps search throw patches the prototype of `AppSource`, imported by the file URI the extension system loaded, and restores it.
- **Paste back (section 7.2):** the checks paste into an invented Gtk 4 client and into Ptyxis running `cat` under `stty raw`. Mutter gives the seat a keyboard only while a keyboard device exists (`lookup_device_capabilities` in `src/wayland/meta-wayland-seat.c`, Mutter 51.2) and the headless shell has none, so a second virtual keyboard stands in for the desktop's. A stand-in settles only after Kompas disposed its device.

A check that clicks a row first waits until the stage picks it. A pick skips an actor and its children when the point lies outside the paint volume that `clutter_actor_finish_layout` stored for it. That volume updates only in the frame update, while `get_transformed_extents` lays out a new row at once (`clutter_actor_pick` and `clutter_actor_get_transformed_extents` in `clutter/clutter/clutter-actor.c`, `handle_frame_clock_frame` in `clutter/clutter/clutter-stage-view.c`, Mutter 51.2), so a press sent before the next frame lands on the popup root (#124). People click only drawn rows: Kompas needs no change.

`shortcut-toggles` waits until Mutter resolves Super and the slash key to a binding. `meta_prefs_add_keybinding` only queues a change, and Mutter rebuilds its binding table in an idle callback at `META_PRIORITY_PREFS_NOTIFY` (`src/core/keybindings.c`, `src/core/prefs.c` and `src/meta/common.h`, Mutter 51.2). Until then the table holds the binding from before `disable()`, whose handler is marked removed (#126). The check polls `meta_display_get_keybinding_action` until it returns an action other than `NONE`; in a container held to 2 CPUs the rebuild took at most 161 ms. A person does not press the shortcut that soon, so Kompas needs no change.

New Window on the window app starts a second copy of its client, because `shell_app_open_new_window` (`src/shell-app.c`, GNOME Shell 51.2) launches an app again when it has no `new-window` action. On a loaded runner the copy can map its windows late, so the cleanup waits, with a time limit, until each extra copy has mapped both windows and then closes them (#135). No specification governs these three waits: our own design.

After a run, the script stops every process whose environment carries the tree's `XDG_RUNTIME_DIR`, lazily unmounts what is mounted under the tree (gvfs and the document portal use FUSE) and removes the tree, because services a crashed shell activated outlive `dbus-run-session` and one recreates `runtime/dconf/user` after a plain `rm`. `--self-test-cleanup` ends the shell with SIGKILL after the first passing check and fails if a process, a mount or the tree is left. No specification governs this: our own design.

`make test` runs `scripts/test-shell.fish`, which builds the zip, creates a `mktemp -d` tree, installs Kompas, the test extension, two fixture extensions and the invented apps there, and starts the shell in a clean `env -i` environment. The extension waits for `startup-complete`, runs the checks and logs `KOMPAS-TEST PASS <name>` or `KOMPAS-TEST FAIL <name>: <reason>` per check, then `KOMPAS-TEST DONE`. The script stops the shell at `DONE` or after 600 seconds (`KOMPAS_TEST_TIMEOUT`) and exits non-zero on a failed check, a missing `DONE`, a `Clutter:ERROR` abort, `Bail out` or a JavaScript error from a `kompas*` extension. It also fails on a `Gjs-CRITICAL` logged after `DONE` (section 5.1), which names no Kompas file even when Kompas causes it, and on one whose stack names a `kompas*` file. A critical whose stack names only shell files passes: after a check that used a virtual device, the shell's `KeyboardManager` (`js/ui/keyboard.js`, tag 51.2) reads `device_type` from a device Mutter has already disposed (`scripts/lib/shell-log.fish`). `KOMPAS_TEST_ONLY=<name>` runs one check; an unknown name fails the run.

With `--screenshots <dir>` the extension saves the popup after the checks, in the dark and light style, as `screenshot-checks.js` lists them, with `screenshot_area`, which paints on demand (`src/shell-screenshot.c`, tag 51.2). The step disables `enable-animations`, because St animates a style change such as the selected row's background only while animations are on (`st_widget_recompute_style` in `src/st/st-widget.c`, tag 51.2). CI omits it.

Ground: `--headless` selects Mutter's headless native backend (`src/core/meta-context-main.c`, Mutter 51.2), and GNOME Shell loads an extension only from `gnome-shell/extensions/<uuid>/` in a data directory (`js/ui/extensionSystem.js` and `collectFromDatadirs` in `js/misc/fileUtils.js`, tag 51.2). No specification governs the harness: our own design.

### 13.3 Continuous integration

GitHub Actions runs every fish guard of `scripts/checks/` on the runner (job `guards`) from one loop step, which names each guard in the log and fails at the end with the list of failed guards, so a new guard needs no workflow edit. The exception is `pot.fish`, which needs gettext 0.24 or later and runs in job `shell`'s Fedora container before the shell test (section 5.8) and `make check` in the build container (job `check`). Job `shell` builds `dist/` in the same container, then runs `scripts/test-shell.fish --no-build`, alone and with `--rtl`, `--monitors` and `--self-test-cleanup`, in a `fedora:45` container, which packs the zip with `make pack`. The container installs the `gnome-shell` package Fedora 45 ships on the day of the run, which can move past 51.2 with a point release. The window client of section 13.2 needs no package of its own, because the `gnome-shell` package requires `gjs` and `gtk4`; the same holds for the paste entry client. The paste terminal checks need `ptyxis`, which the container installs. Mutter renders in software there, with no GPU. The job first removes `/run/systemd/seats`, because the image has that folder without a running systemd and `js/misc/loginManager.js` (tag 51.2) would then pick logind. That step lives in the workflow, never in the harness, which also runs on a developer's machine. The container needs no system D-Bus, because the harness gives the shell its throwaway bus instead (section 10.5). One required job named `conclusion` depends on all other jobs and fails unless each of them succeeded, so a failed, cancelled or skipped job fails the required check.

Ground: the `needs` context and its `result` values in <https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#needs-context>. No specification governs the job layout: our own design.

### 13.4 Scripts on a real systemd

`scripts/test-systemd.fish` starts a Podman container with systemd as its init and runs the copy and argument builder of `dist/` against the user manager of a user in it (`scripts/systemd-test/`). It checks the text, the service's properties, the removal of the copy, what a script leaves running, the 30 s limit, a script that ignores the stop signal, the end of the graphical session, a fork bomb, a memory hog and `loginctl terminate-user`. The fork bomb and the memory hog run only under the container's own memory and process limits, which the script tries with something harmless first. CI does not run it. Run it after `make build` when section 10.15 changes.

A user's slice may take 33 % of the tasks (`user-.slice.d/10-defaults.conf`). Under the container's limit that is less than a script's 4096, so the container's slice gets no limit of its own. The test does not run the extension, so no check covers a logout of a real GNOME session.

Ground: `--systemd=always` in podman-run(1); loginctl(1). No specification governs the test: our own design.

### 13.5 A second monitor and the use of apps

`make test` runs the harness plain, with `--rtl` and with `--monitors`. `--monitors` adds a second `--virtual-monitor` of 800 by 600, to the right of the first, and runs only `monitor-checks.js`, so the other checks keep their one monitor. The checks turn the second monitor off and on with `ApplyMonitorsConfig` of `org.gnome.Mutter.DisplayConfig`. This run turns hot corners off, because a new virtual pointer's first motion lands at y 0.

For the order by use (section 6.6), the harness writes the shell's `application_state` file before the shell starts, with a use for two invented apps. The shell also counts a use for every app that ran, so the test extension keeps only the invented apps in `Shell.AppUsage.get_most_used()`, and the apps one check starts do not reorder the results of the next.

Ground: `add_virtual_monitor_cb` in `src/core/meta-context-main.c` and `ApplyMonitorsConfig` in `data/dbus-interfaces/org.gnome.Mutter.DisplayConfig.xml` (Mutter 51.2); `restore_from_file` and `on_app_state_changed` in `src/shell-app-usage.c` (GNOME Shell 51.2). No specification governs the separate run: our own design.

### 13.6 Speed

`scripts/measure.fish` runs the harness of section 13.2 with the measurements of `tests/shell/kompas-test@local/measure.js` in place of the checks. It prints times and memory and judges none of them. CI and `make test` do not run it. All data is invented on each run (`measure-data.js`), in a typical and a large size.

A time ends at the first `after-paint` of the stage that shows the expected state. Mutter emits it after the stage is painted and before the frame is displayed (`clutter/clutter/clutter-stage.c`, tag 51.2). The clock is `g_get_monotonic_time`. Each number comes from 55 runs, of which the first 5 are dropped. Before each run the shell is idle, and the start falls at a random point of a frame, so a time includes the wait for the next frame. A measured key press goes through the input method, which asks IBus and waits for the answer (`vfunc_filter_key_event` in `js/misc/inputMethod.js`, tag 51.2), so such a time can span two frames, as it does when you type. The times of `toggle()` and `setQuery()` are those of the calls alone, without a frame. `enable()` is timed without the first import of the modules, the reading of the history file and Mutter's rebuild of the keybindings. The fake provider runs inside the shell process and shares its main loop.

A headless run shows the cost of Kompas's code, how it grows with the data, and what memory and actors do over many openings. It does not show the paint cost on your monitors and scale, the wait for the display, the delay of input hardware, a cold disk cache, the icons and providers of your apps, or the load of other extensions.

No specification governs this: our own design.

## 14. Releases

| Release | Results and features |
| --- | --- |
| v0.1.0 | Apps |
| v0.2.0 | Open windows, search providers, actions (section 7), pick history ranking (section 8), configurable empty state, preferences window |
| v0.3.0 | No new features: build limits on complexity and the refactors that keep the code within them |
| v0.4.0 | Commands: dark style, caffeine, Wi-Fi, Bluetooth, airplane mode, Kompas preferences, and a web search row (section 10) |
| v0.5.0 | A calculation or conversion answered in the first row, quick links, power commands (sections 10.6 to 10.8) |
| v0.6.0 | Files: file search through GNOME's index, preview pane (sections 6.5, 5.9 and 5.13) |
| v0.7.0 | Snippets, aliases, hotkeys for single results, clipboard history as an option that is off by default (sections 10.9 to 10.12) |
| v0.8.0 | Layout: apps and commands as a row of icons, other results in cards, headings that open the app with the same search (sections 5.10 to 5.12) |
| v0.9.0 | Scripts: your own commands, run as separate programs outside the shell process |
| v1.0.0 | Measured speed, accessibility, a comparison with other launchers, a full manual test round, two weeks of daily use |
| v1.1.0 | Ask an assistant: hand a question to an assistant in your browser, or read its answer in the popup |

Language mode (section 11) follows v0.4.0 and has no release number yet.

Ground: No specification governs this: our own design.
