---
name: mutter-keybinding-rebuild
description: A keybinding added with addKeybinding goes live only after Mutter's idle rebuild; how #126 was found and reproduced
metadata:
  type: reference
---

Found on #126, where `shortcut-toggles` failed in most CI runs and never on a
developer machine:

- **A new binding is not live at once.** `meta_prefs_add_keybinding`
  (`src/core/prefs.c`, Mutter 51.2) only queues a keybindings change. The
  binding table is rebuilt in an idle callback at `META_PRIORITY_PREFS_NOTIFY`
  (`G_PRIORITY_DEFAULT_IDLE + 10`), and until then a key press finds no
  handler. A check that presses a shortcut right after an `enable()` waits
  for `global.display.get_keybinding_action(keycode, mask)` to return an
  action other than `NONE` (docs/architecture.md section 13.2).
- **Reproduce CI timing locally** with the `shell` job's container command
  and `podman run --cpus=2`. The pair `disable-while-open` then
  `shortcut-toggles` failed 6 of 6 that way, while the issue records 6 of 6
  passes on the host.
- **Mutter's own trace** shows where a key went: pass
  `MUTTER_DEBUG=input-events,keybindings,input` into the shell's environment.
  `No handler found for this event in this binding table` before
  `Rebuilding key binding table from preferences` was the evidence here.
- **GJS traps:** `Meta.PRIORITY_PREFS_NOTIFY` reads as 10, not 210, so an
  idle keyed to it proves nothing. `Meta.prefs_get_keybinding_action` throws
  for a dynamic action such as 131, because its return type is the
  `KeyBindingAction` enum.
- A stage `captured-event` handler saw none of the key events while the
  popup held its grab, so it is no probe for where a key went.
