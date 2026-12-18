---
name: headless-shell-testing
description: How to run GNOME Shell headless and isolated for tests, and drive it from a test extension
metadata:
  type: reference
---

This worked on GNOME Shell 51.2 for the Search Light fork:

- Make a throwaway folder with `home`, `config`, `data`, `cache` and
  `runtime` (mode 700), and install the extension under test and a test
  extension into `data/gnome-shell/extensions/`.
- Run with a clean environment: `env -i HOME=... XDG_CONFIG_HOME=...
  XDG_DATA_HOME=... XDG_CACHE_HOME=... XDG_RUNTIME_DIR=... dbus-run-session
  -- ...`. Inside, set `org.gnome.shell enabled-extensions` with
  `gsettings` (it writes to the throwaway dconf), then run
  `gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800`
  under `timeout`.
- The test extension gets the extension under test with
  `Main.extensionManager.lookup(uuid).stateObj` and logs one line per check
  with a fixed prefix; the runner greps the log for those lines,
  `Clutter:ERROR`, `Bail out` and `JS ERROR`.
- GNOME Shell starts in the overview; hide it before testing a popup.
- Disabling and re-enabling the extension under test also re-enables the
  test extension, which starts a second run. Guard against that.
- Check afterwards that no process from the run is left (look for the
  throwaway path in `/proc/*/environ`).

Learned while building Kompas's harness (`scripts/test-shell.fish`):

- An extension that throws while loading is logged as
  `GNOME Shell-CRITICAL ... Extension <uuid>: Error: ...`, not `JS ERROR`.
  Grep for both.
- `Main.extensionManager.disableExtension()` and `enableExtension()` only
  write GSettings, so the state changes later: wait for it.
- The first absolute motion of a new virtual pointer lands at y 0 and can
  trigger the hot corner, which opens the overview.
- The leak check finds Kompas actors by the `kompas-` name prefix, so every
  actor Kompas creates needs a `kompas-*` name.
- In a container, see [[ci-headless-container]].
