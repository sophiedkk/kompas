# Sources

Kompas answers to these sources, never to memory and never to how another
extension does it:

1. **GNOME Shell, Mutter and GJS source** at the version Kompas targets
   (51): <https://gitlab.gnome.org/GNOME/gnome-shell>,
   <https://gitlab.gnome.org/GNOME/mutter>,
   <https://gitlab.gnome.org/GNOME/gjs>. The installed shell carries its
   JavaScript in its resources, and that is the version that runs.
2. **The official documentation:** the GJS API reference
   (<https://gjs-docs.gnome.org/>), the extensions guide
   (<https://gjs.guide/extensions/>) and the GNOME developer documentation.
3. **D-Bus interfaces** from their XML in the GNOME Shell source, for
   example `data/dbus-interfaces/org.gnome.Shell.SearchProvider2.xml`.
4. **freedesktop specifications**, for example the Desktop Entry
   Specification for `.desktop` files.

## Citing

A decision a reviewer could question cites its source in a
`// NOTE:` comment (`comments.md`) or in `docs/architecture.md`. Cite a
tagged version or a documentation page, never a branch head that moves.
Where no source governs a decision, say so: "no specification governs
this: our own design".

Another extension (Search Light included) is prior art, not an authority.
