# Kompas

Kompas is a keyboard launcher for GNOME Shell. You press a shortcut, type a
few letters and pick an app, an open window or a search result from the popup. It draws its own
popup and leaves the overview alone. The design is recorded in
[`docs/architecture.md`](docs/architecture.md).

Kompas targets GNOME Shell 51 only. It is not on extensions.gnome.org; you
build and install it from this repository.

## What works

The [milestones](https://github.com/sophiedkk/kompas/milestones) list what
each release brings. Built so far:

- **Popup and shortcut:** Super+/ opens a popup with a search entry, and Escape, Super+/ again or a click outside closes it.
- **App results:** type part of an app's name, a keyword, its generic name (such as "web browser") or its program name, move with Up and Down, and press Enter or click to open it. If the app is already running, Enter switches to it, and Ctrl+Enter or Ctrl+click opens a new window.
- **Window results:** type part of an open window's title or its app's name, and press Enter or click to switch to that window, on any workspace. A matching window sits right above its app.
- **Search provider results:** results from GNOME search providers (Files, Characters, Calculator, Settings and any app that installs one) appear in their own groups below the apps, as they arrive, honouring the providers you turned off or reordered in Settings.
- **Result actions:** Enter runs a result's default action, and Tab, the Menu key or Shift+F10 (or a right click) replaces the list with all its actions: open, new window and quit for an app, switch and close for a window, open, show in Files and copy path for a file. Escape or the same key goes back to the results, and typing searches again.
- **Paste back:** a Characters or Calculator result pastes its text into the window you were in: Kompas closes, puts the text on the clipboard and presses Ctrl+V for you, or Ctrl+Shift+V in a terminal. The window has to accept that keystroke as paste; when it does not come back into focus, the text stays on the clipboard for you to paste yourself. Copy is the result's other action.
- **Pick history:** a result you picked moves up the next time you type the same letters, within its own group. The more often and the more recently you picked it, the higher it ranks, and an old pick loses half its weight every two weeks. Kompas keeps the picks in `~/.local/share/kompas/history.json`: the letters you typed, the result's id, a count and the time of the last pick.
- **Empty state:** before you type, the popup shows the last 5 results you opened from Kompas (apps and windows that are still open). You can switch it to show nothing or the apps pinned in the dash in the settings.
- **Result rows:** a small icon at the start of each row tells a window from an app, and a second line shows the window's app or the app's description.
- **Settings window:** set the shortcut, what shows before you type, the number of results and the popup size, and see when another shortcut uses the same keys.

## Build and install

You need GNOME Shell 51, Podman, `make` and `gnome-extensions`. Node and npm
run only inside the build container, so you don't install them on your
computer.

```sh
make check     # type check, lint, format check, dead-code check, unit tests
make install   # build the zip and install it with gnome-extensions
make test      # run Kompas in a throwaway headless GNOME Shell (needs fish)
```

To see the popup without installing it, `fish scripts/test-shell.fish
--screenshots <dir>` runs the same test and then saves `popup-dark.png` and
`popup-light.png` in `<dir>`.

GNOME Shell loads an extension's code once per session. After you install or
reinstall Kompas, log out and back in, then turn it on:

```sh
gnome-extensions enable kompas@sophiedkk.github.io
```

## Settings

Open Kompas's settings in the Extensions app (the gear next to Kompas), or run
`gnome-extensions prefs kompas@sophiedkk.github.io`. The window sets:

- **Shortcut:** click the row and press the new keys. Escape cancels and Backspace removes the shortcut. When a GNOME shortcut, a custom shortcut, another enabled extension or a shortcut you approved for an app (through the desktop's global shortcuts dialog) uses the same keys, the row names it. While you press the keys, GNOME may ask whether the window may take shortcuts that GNOME uses; allow it, so a key that GNOME already uses reaches the window.
- **Before you type:** the last 5 results you opened from Kompas (the default), nothing, or the apps pinned in the dash.
- **Maximum results:** how many apps and windows a search lists, 1 to 20 (default 8). Search provider groups come on top of these.
- **Popup size:** 0.75 to 1.5 times the shell's text size (default 1.00).

Each change applies the next time you open the popup. Kompas also writes a
warning that names a clashing shortcut to the journal
(`journalctl --user -b | grep Kompas`).

You can also change a setting with `gsettings`, for example:

```sh
gsettings --schemadir ~/.local/share/gnome-shell/extensions/kompas@sophiedkk.github.io/schemas \
  set org.gnome.shell.extensions.kompas kompas-toggle "['<Super>space']"
```

The keys are `kompas-toggle`, `empty-state` (`recent`, `nothing` or
`favourites`), `max-results` and `popup-scale`.

## License

GPL-3.0-or-later. See [`LICENSE`](LICENSE).
