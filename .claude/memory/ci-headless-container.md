---
name: ci-headless-container
description: The setup step GNOME Shell 51 needs to run headless inside a Fedora container, as CI does
metadata:
  type: reference
---

`gnome-shell --headless` runs in `registry.fedoraproject.org/fedora:45` on
a GitHub `ubuntu-24.04` runner with software rendering, once
`/run/systemd/seats` is removed (job `shell` in
`.github/workflows/ci.yml`, found on #5). The image has that folder without
a running systemd. `haveSystemd()` in `js/misc/loginManager.js` (tag 51.2)
only tests the folder, picks logind, and the shell fails in `LayoutManager`
startup with "Could not connect".

Keep the step in the workflow: the harness runs on developer machines too.
The container needs no system D-Bus, because the harness points
`DBUS_SYSTEM_BUS_ADDRESS` at its throwaway bus (#238). The `dbus-daemon`
package stays, because it holds `dbus-run-session`
([[headless-shell-testing]]).
