# Testing

- Never weaken, skip or delete a test, and never widen a tolerance, to make
  a build pass. Never edit a test to route around a bug it exposes. If the
  fix is unclear, leave the test failing with a `// TODO(#N):`.
- Every error path a change adds gets a test that asserts the failure.
- One behaviour per test case. Coverage only grows.

## Where tests live

- **Unit tests (Vitest):** code with no GNOME imports (matching, ranking,
  pick history, parsing) is plain TypeScript and tested in the container.
  Keep that code free of `gi://` and `resource://` imports so it stays
  testable.
- **Shell tests:** everything that touches GNOME Shell runs in the headless
  harness: `gnome-shell --headless --wayland` under `dbus-run-session`, with
  its own `HOME`, `XDG_*` folders and D-Bus, driven by a test extension. It
  never touches the developer's session or settings.

## Waiting in tests

A shell test waits for a state (a signal, a property, an actor being
mapped) with a time limit, never for a fixed sleep that happens to be long
enough. Fixed sleeps fail on a loaded CI runner.

## Data

Every name, path and value in a test is invented for it. No personal data,
no real account names, no tokens.
