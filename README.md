# Kompas

[![CI status on main](https://github.com/sophiedkk/kompas/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sophiedkk/kompas/actions/workflows/ci.yml?query=branch%3Amain)
[![Latest release](https://img.shields.io/github/v/release/sophiedkk/kompas)](https://github.com/sophiedkk/kompas/releases/latest)
[![Supported GNOME Shell version, from metadata.json](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fsophiedkk%2Fkompas%2Fmain%2Fmetadata.json&query=%24%5B%22shell-version%22%5D&label=GNOME%20Shell)](metadata.json)
[![License](https://img.shields.io/github/license/sophiedkk/kompas)](LICENSE)

![The Kompas popup over the desktop, searching for "bro": Tor Browser, Firefox and Chromium as app results, then a Settings group with Network and Wi-Fi, and a Characters group with Broken Bar.](docs/screenshot.png)

Kompas is a keyboard launcher for GNOME Shell. You press a shortcut, type a
few letters and pick an app, an open window or a search result from the popup. It draws its own
popup and leaves the overview alone. The design is recorded in
[`docs/architecture.md`](docs/architecture.md).
[What Kompas protects](docs/architecture.md#49-what-kompas-protects) says what
it guards against and what it does not.

Kompas targets GNOME Shell 51 only. It is not on extensions.gnome.org: each
[release](https://github.com/sophiedkk/kompas/releases) carries a zip you
install yourself, or you build it from source.

## Install

1. Download the zip from the latest release and install it:

   ```sh
   curl -fsSL -o ~/.cache/kompas.zip https://github.com/sophiedkk/kompas/releases/latest/download/kompas@sophiedkk.github.io.shell-extension.zip && gnome-extensions install --force ~/.cache/kompas.zip
   ```

   If you'd rather download by hand, take
   `kompas@sophiedkk.github.io.shell-extension.zip` from the
   [latest release](https://github.com/sophiedkk/kompas/releases/latest) and
   run `gnome-extensions install --force` on it.
2. Log out and back in. GNOME Shell loads an extension's code once per
   session, so it only sees the new version after you log in again.
3. Turn it on:

   ```sh
   gnome-extensions enable kompas@sophiedkk.github.io
   ```

4. Press Super+K to open the popup. The first time, a notification names the
   shortcut and offers the settings, where you can change it.

To update, repeat steps 1 and 2. To remove Kompas, run
`gnome-extensions uninstall kompas@sophiedkk.github.io`.

## What works

The [milestones](https://github.com/sophiedkk/kompas/milestones) list what
each release brings. Built so far:

- **Popup and shortcut:** Super+K opens a popup with a search entry, and Escape, Super+K again or a click outside closes it. The popup and its messages show on the monitor of the focused window, or the one with the pointer.
- **App results:** type part of an app's name, a keyword, its generic name (such as "web browser") or its program name. You can type several words, in any order: "writer libre" finds LibreOffice Writer. A result has to hold every word, and one that holds what you typed as a whole comes first. This also works for commands, windows, quick links and snippets. Among apps that match equally well, the one you use most comes first. Apps and commands show as a row of icons: move along it with Right and Left while the text cursor is at the end of what you typed, and press Enter or click to open one. If the app is already running, Enter switches to it, and Ctrl+Enter or Ctrl+click opens a new window. In the app's action list, Ctrl+Enter does that too, whichever action is selected. The list also has the app's own actions, such as New Private Window, and typing the app's name with the action's name, such as "firefox private", finds one. When nothing else matches, a typo such as "firfox" still finds the app or command.
- **Window results:** type part of an open window's title or its app's name, and press Enter or click to switch to that window, on any workspace. Matching windows stand in a card of their own, below the apps.
- **Search provider results:** results from GNOME search providers (Files, Characters, Calculator, Settings and any app that installs one) appear in their own cards below the apps, each with its provider's name beside it, as they arrive, honouring the providers you turned off or reordered in Settings.
- **File results:** the Files card finds files by name in GNOME's file index (LocalSearch) and shows each file's folder and when it last changed. It leaves out what the index leaves out, such as hidden files. Without an index, or when the index does not answer in 2 seconds, the Files app answers instead. Turning Files off in Settings > Search turns this card off.
- **Answers:** type a calculation, a percentage such as "15% of 80", or a unit or currency conversion such as "10 km in miles", and the answer is the first row, in large text, with what you typed below it. Enter pastes it, and the other actions copy it or open it in Calculator. GNOME Calculator does the calculating, so there is no answer when Calculator is missing or turned off in Settings > Search, and a currency conversion needs rates that Calculator has stored.
- **Result actions:** Enter runs a result's default action, and Tab, the Menu key or Shift+F10 (or a right click) replaces the list with all its actions: open, new window, quit, Set Alias and Set Hotkey for an app, switch and close for a window, open, show in Files and copy path for a file. When a result has more than one action, the selected row or icon also shows a button with three dots that opens the list. The list shows the key beside an action that has one: F9 for the preview and Ctrl+Enter for a new window. Escape or the same key goes back to the results, and typing searches again.
- **Preview:** F9 opens and closes a pane beside the list that shows a file's thumbnail, first lines or folder contents with its details, an app's description and open windows, and a snippet's or copied text in full. The action list of a file, app, command, snippet or clipboard item has Show Preview for the mouse, with F9 beside it.
- **Paste back:** a Characters or Calculator result pastes its text into the window you were in: Kompas closes, puts the text on the clipboard and presses Ctrl+V for you, or Ctrl+Shift+V in a terminal. The window has to accept that keystroke as paste; when it does not come back into focus, the text stays on the clipboard for you to paste yourself. Copy is the result's other action.
- **Commands:** type "dark" to find Dark Style, a command with an On or Off badge. Enter turns dark style on or off and closes the popup, and the badge follows a change you make elsewhere while the popup is open. Kompas itself keeps the colours of the top bar, which stays dark when you turn dark style off. Type "settings" or "preferences" to find Kompas Preferences, which opens Kompas's own preferences window. Type "caffeine" to keep the screen from dimming and blanking until you turn it off; caffeine also ends when the screen locks. Type "wifi" to turn Wi-Fi on or off through NetworkManager; when a hardware switch turned it off, it shows Blocked and Enter tells you why. Type "bluetooth" or "airplane" to switch Bluetooth or airplane mode the same way. Type "disturb" to turn Do Not Disturb on or off, and "night light" to do the same for Night Light, which is listed only where your hardware can do it. Type "screenshot" to open GNOME's screenshot view, without Kompas in the picture. Lock Screen, Suspend, Log Out, Restart and Power Off are commands too. Lock Screen and Suspend act at once, and GNOME asks you to confirm the other three unless you turned that prompt off. Kompas does not record them or list them among your recent results.
- **Web search:** every search ends with a "Search the Web for" row, in a card headed Web. Nothing is sent until you select that row and press Enter, or click it: then your default browser opens the web search address, DuckDuckGo unless you change it, with what you typed in it. Kompas never selects the row for you and does not record it.
- **Addresses and paths:** type a web address such as `example.org`, or a path that starts with `/` or `~/` and exists, and press Enter to open it in your browser, in Files or in the app for the file. Only `http` and `https` open. A program, a package or a disk image is shown in Files, and Open is its second action. Kompas connects to nothing itself and records none of it.
- **Quick links:** a quick link is a name, an address and an optional keyword. Type `!`, the keyword and what you look for, such as `!w lighthouse`, and the first row searches that site, so Enter opens it in your browser. Type `!` alone, or the start of a keyword, to list the links. You also find a link by its name, in the Quick Links card. Kompas starts with Wikipedia (`w`), GitHub (`gh`) and OpenStreetMap (`osm`), and you add, change and remove links in the settings. Kompas does not record a search through a link.
- **Snippets:** a snippet is a saved piece of text with a name, which you write in the settings. Type part of the name, or `;` to list them all, and Enter pastes the text into the window you were in; Copy is the other action. The settings keep snippets as plain text, so don't save passwords in one.
- **Scripts:** an executable file in `~/.config/kompas/scripts` that starts with `#!` shows in the results. Kompas asks you to approve it in the settings, where you see its whole text with its line numbers, and asks again when the file changes. Enter, an alias or a hotkey then runs it as a service of the systemd user manager, from a private copy of the approved bytes. A script with `kompas.text:` first asks for a line of text, at most 4 KiB, which it gets as `$1`. A script with `kompas.output: message` shows the first line of its output as a notification, and is stopped after 30 seconds or 64 KiB of output.
- **Clipboard history:** off by default. When you turn it on in the settings, Kompas keeps the last 50 texts and PNG images you copy, in memory only, until you log out. It skips what an app marks as secret, what you copy while an app you list has the focus, and the snippets it puts on the clipboard itself. Choose Clipboard History, or give it a hotkey, to see what you copied, newest first: type to search it, and Enter pastes the item into the window you were in. An item's other actions copy it, save a text as a snippet or remove it. Escape returns to the normal search. Pause Clipboard History stops recording until you resume it, and Clear Clipboard History empties the history. A screen lock keeps the history; turning the history or Kompas off clears it. An app that does not mark a password as secret gives Kompas no way to tell, so the history keeps it.
- **Aliases:** an alias is your own short name for one app, command, quick link or snippet. To set one, open the result's actions and choose Set Alias…, which opens the settings window. When what you type is the alias, that result comes first, with the alias as its badge unless it already has one. Capitals and accents don't matter.
- **Hotkeys:** a hotkey is your own keyboard shortcut for one app, command, quick link or snippet. To set one, choose Set Hotkey… in the result's actions, press the keys in the settings window and choose Set. Pressing them runs the result's default action without opening Kompas, also in the overview. A snippet's hotkey pastes once you let go of Ctrl, Shift, Alt and Super; after a second the text stays on the clipboard instead. You can have ten hotkeys.
- **Pick history:** a result you picked moves up the next time you type the same letters, within its own card, or among the icons. The more often and the more recently you picked it, the higher it ranks, and an old pick loses half its weight every two weeks. When a result keeps ranking too high, its action Forget Picks makes Kompas forget it, for everything you typed. Kompas keeps the picks in `~/.local/share/kompas/history.json`: the letters you typed, the result's id, a count and the time of the last pick.
- **Empty state:** before you type, the popup shows the last 5 results you opened from Kompas (apps, commands and windows that are still open). You can switch it to show nothing or the apps pinned in the dash in the settings.
- **Icons and cards:** apps and commands come first, as one row of at most six icons, fewer in a narrow popup. A command shows its state below its name. Down goes from the icons to the cards, and Up returns to the icon you left. Below the icons comes a card each for Quick Links, Snippets, Windows and each search provider, with the heading beside its results. Quick Links, Snippets and Windows list at most 5 each, and `!` and `;` list all. A row in a card is one line: the icon, the name and a dimmed description, such as the window's app or the app's comment. In a narrow popup a heading stands above its results. A heading with an arrow belongs to an app: a click on it opens its app with the same search, as in GNOME's overview, and the heading says how many more results the app has. From the keyboard, the actions of each of its results end with Search in and the app's name.
- **Screen readers:** the popup, its cards and the buttons in the settings have names, and the status line, a script's hint and errors in the settings are read out. With Large Text or on a small monitor the popup stays on the screen, and its list scrolls.
- **Keyboard shortcuts:** Ctrl+N and Ctrl+P move like Down and Up, by the letters of your keyboard layout. Page Up and Page Down move by a page in the results, the actions and the clipboard history. Ctrl+, opens Kompas's settings from the popup, and Ctrl+? opens them on the list of the popup's keys. In the settings window, the Keyboard Shortcuts row or Ctrl+? opens that list.
- **Input methods:** while you compose a word, for example in Japanese or Chinese, Enter, Escape, the arrows and the popup's other keys go to your input method.
- **Settings window:** set the shortcut, what shows before you type, the popup size, the web search address, your quick links, snippets, approved scripts, clipboard history, aliases and hotkeys, and see when another shortcut uses the same keys.

## Build from source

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

After `make install`, log out and back in and turn Kompas on, as in steps 2
and 3 of [Install](#install).

### Try a build without logging out

`make run` installs the build and opens a second GNOME Shell in a window, which
loads the new Kompas as it starts. Close the window, change the code and run it
again. It needs the `mutter-devkit` package (`sudo dnf install mutter-devkit` on
Fedora).

The window uses your own home folder, so your apps, files and Kompas's pick
history are there. It reads a copy of your settings, so a setting you change in
the window, such as High Contrast, leaves your own session alone.

Your desktop takes a shortcut it binds before the window sees it, so in the
window Kompas opens with Super+comma, while your own session keeps its
shortcut. Click into the window first, so it has the keyboard.

Options test other layouts, languages and shortcuts:

```sh
make run RUN_ARGS=--rtl                             # right-to-left layout
make run RUN_ARGS="--language nl"                   # Dutch text
make run RUN_ARGS="--shortcut '<Super>backslash'"   # another key in the window
```

## Settings

Open Kompas's settings in the Extensions app (the gear next to Kompas), or run
`gnome-extensions prefs kompas@sophiedkk.github.io`. The window sets:

- **Shortcut:** click the row and press the new keys. Escape cancels and Backspace removes the shortcut. When a GNOME shortcut, a custom shortcut, another enabled extension or a shortcut you approved for an app (through the desktop's global shortcuts dialog) uses the same keys, the row names it. While you press the keys, GNOME may ask whether the window may take shortcuts that GNOME uses; allow it, so a key that GNOME already uses reaches the window.
- **Before You Type:** the last 5 results you opened from Kompas (the default), nothing, or the apps pinned in the dash.
- **Popup Width:** 30 to 80 text widths (em), 48 by default.
- **Height of the List:** 4 to 20 units (default 8); a list that is taller scrolls.
- **Web search address:** where the web search row looks, an `http` or `https` address with `%s` for what you type (default `https://duckduckgo.com/?q=%s`).
- **Quick links:** add, change or remove a link. A keyword is one word that no other link has. An address may hold `%s` once, for the text you type after `!` and the keyword, and must then be an `http` or `https` address.
- **Clipboard history:** turn it on or off, and list the apps whose copies it skips. You pick an app from the installed ones, and you can undo a removal. Skipping an app is a best guess, because the clipboard does not say which app a copy comes from.
- **Keyboard:** the Keyboard Shortcuts row, or Ctrl+?, lists the popup's keys.
- **Aliases and hotkeys:** change or remove an alias or a hotkey, with Undo after a removal. You set a new one from the result's actions in Kompas. An alias is 1 to 32 characters, starts with a letter, has no space at either end and belongs to one result only. A hotkey can't use the keys that open Kompas or the keys of another hotkey, and the dialog names other shortcuts that use them.

Each change applies the next time you open the popup. Kompas also writes a
warning that names a clashing shortcut to the journal
(`journalctl --user -b | grep Kompas`).

You can also change a setting with `gsettings`, for example:

```sh
gsettings --schemadir ~/.local/share/gnome-shell/extensions/kompas@sophiedkk.github.io/schemas \
  set org.gnome.shell.extensions.kompas kompas-toggle "['<Super>space']"
```

The keys are `kompas-toggle`, `empty-state` (`recent`, `nothing` or
`favourites`), `popup-width`, `list-rows`,
`web-search-url`, `quick-links`, `snippets`, `clipboard-history`,
`clipboard-skip-apps`, `aliases`, `hotkeys` and `kompas-hotkey-1` to
`kompas-hotkey-10`.

## Use of AI

Most of the code, tests and documentation in this repository were written
with Claude Code, Anthropic's AI coding assistant, directed by the
maintainer. Every change passes the same checks in CI: the type check,
linters, unit tests and the headless GNOME Shell test. Each release also
gets a manual test pass in a real session, recorded in an issue (for
v0.2.0, [#131](https://github.com/sophiedkk/kompas/issues/131)).

## License

GPL-3.0-or-later. See [`LICENSE`](LICENSE).
