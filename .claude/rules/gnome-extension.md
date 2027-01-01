# GNOME Shell extension rules

These come from what broke in Search Light
(`.claude/memory/search-light-lessons.md`).

- **Never touch the overview's actors.** No reparenting of
  `Main.overview.searchEntry` or the search controller, and no overrides of
  `Main.overview` methods or `SearchResult.prototype`. Kompas draws its own
  popup.
- **`disable()` undoes all of `enable()`.** Every signal is connected with
  `connectObject(..., tracker)` and disconnected on disable; every actor
  Kompas adds is destroyed; every source (`GLib.timeout_add`,
  `GLib.idle_add`) is removed; every grabbed accelerator is ungrabbed;
  every `Gio.Cancellable` is cancelled. After `disable()` nothing of Kompas
  runs. Two exceptions: the clipboard history's items stay in memory across
  a screen lock, as data that nothing uses (owner decision 2026-12-24,
  `docs/architecture.md` section 10.11), and a script that shows no output
  finishes in a service of its own (owner decision 2027-01-01, section
  10.15).
- **`prefs.js` has no `connectObject`.** It runs in the preferences
  process, which lacks the shell's signal tracker, so it uses plain
  `connect()` on objects the window owns (`docs/architecture.md` section
  4.3).
- **A tracker per lifetime:** each owner keeps one tracker for each lifetime
  of its signals: the extension's, the popup's, the open popup's, a paste
  wait's. Closing the popup disconnects only the open popup's tracker
  (`docs/architecture.md` section 4.3).
- **No actor changes inside an input or focus handler** when they can
  re-enter the same handler: mark the state first, disconnect the handler,
  then change actors, or defer the change to an idle callback. Opening and closing
  must be safe in any order, including in the same tick.
- **State is committed first:** `close()` sets `closing` before it changes
  any actor, so a second call is a no-op.
- **The shortcut** is a GSettings key registered with
  `Main.wm.addKeybinding(..., Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, ...)`
  and removed with `Main.wm.removeKeybinding(name)` (`docs/architecture.md`
  section 4.2). No raw `grab_accelerator` calls.
- **Timers survive a failing callback.** A callback that throws is logged
  and dropped, never left to stop the timer.
- **Signal names come from the source.** Check a GNOME Shell signal name in
  the pinned source before connecting to it; a wrong name fails silently.
- **No user data in logs.** Log result ids and counts, never typed text or
  clipboard contents.
