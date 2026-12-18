---
name: search-light-lessons
description: Bugs found while maintaining the Search Light fork, and the Kompas rule each one gave
metadata:
  type: reference
---

Kompas replaces a maintained fork of Search Light
(<https://github.com/sophiedkk/search-light>). Its bugs set several rules
in `.claude/rules/gnome-extension.md`:

- **Shell abort on close** (fork issue #2): `hide()` moved the focused
  search entry back to the overview while its `notify::key-focus` handler
  was still connected. The focus change called `hide()` again mid-teardown,
  and Clutter aborted with `clutter_actor_real_unrealize: assertion failed:
  (!clutter_actor_is_mapped (self))`. Rules: never borrow overview actors;
  commit state first, disconnect, then change actors.
- **Paste needed Escape** (upstream icedman/search-light#61): GNOME's
  `SearchResult.activate()` calls `Main.overview.toggle()` to close, and
  Search Light's override of it kept the popup open with focus. Rule: no
  overrides of `Main.overview` or `SearchResult.prototype`.
- **Overview tracking never worked** (fork issue #3): it connected to
  `overview-showing` and `overview-hidden`; GNOME Shell's `Overview` emits
  `showing` and `hidden`. Its per-popup cleanup also disconnected the
  extension's long-lived signals. Rules: check signal names in the source;
  two signal trackers.
- **Timer died on one error** (fork issue #4) and **shortcut grab leaks**
  (fork issue #5): an exception escaped a `GLib.timeout_add` callback, and
  `ungrab_accelerator()` got a string id. Rules in
  `gnome-extension.md`.
