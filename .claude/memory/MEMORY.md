# Memory index

Learnings about Kompas, tracked in git so every session and machine shares
them ([[memory-lives-in-repo]]). One file per fact, one line per file here.

- [Memory lives in the repo](memory-lives-in-repo.md): project learnings go in this folder through a pull request, never only in a per-user memory folder
- [Owner work style](owner-work-style.md): plan design decisions together with a recommended option; issue first, then one PR at a time with auto-merge
- [Search Light lessons](search-light-lessons.md): the four bugs found in Search Light and the rule each one gave Kompas
- [Headless shell testing](headless-shell-testing.md): how to run GNOME Shell headless with its own home, settings and D-Bus, and drive it from a test extension
- [CI headless container](ci-headless-container.md): the setup step GNOME Shell needs to run headless in a Fedora container on a GitHub runner
- [Mutter keybinding rebuild](mutter-keybinding-rebuild.md): a binding added by enable() goes live only after Mutter's idle rebuild; reproducing CI timing with `podman run --cpus=2` and MUTTER_DEBUG
- [Toolchain gotchas](toolchain-gotchas.md): the TypeScript pin, Biome and Markdown, @girs duplicate overloads, podman volume labels
