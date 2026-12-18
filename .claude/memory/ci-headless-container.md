---
name: ci-headless-container
description: Two setup steps GNOME Shell 51 needs to run headless inside a Fedora container, as CI does
metadata:
  type: reference
---

`gnome-shell --headless` runs in `registry.fedoraproject.org/fedora:45` on
a GitHub `ubuntu-24.04` runner with software rendering, once two steps run
first (job `shell` in `.github/workflows/ci.yml`, found on #5):

- **Remove `/run/systemd/seats`.** The image has that folder without a
  running systemd. `haveSystemd()` in `js/misc/loginManager.js` (tag 51.2)
  only tests the folder, picks logind, and the shell fails in
  `LayoutManager` startup with "Could not connect".
- **Start a system D-Bus** (`mkdir -p /run/dbus; dbus-daemon --system
  --fork`). `TimeLimitsManager` and other clients need one.

Keep both in the workflow. The harness runs on developer machines too and
must never start a system bus there ([[headless-shell-testing]]).
