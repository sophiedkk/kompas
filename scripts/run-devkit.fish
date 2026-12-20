#!/usr/bin/env fish
# Starts a second GNOME Shell in a window, with the Kompas that `make install` put in
# place, so a new build needs no log out (issue #152).
# Usage: scripts/run-devkit.fish [--rtl] [--language <code>] [--shortcut <accelerator>]
# --rtl lays the shell out right to left; --language sets LANGUAGE, for example nl;
# --shortcut opens the window's popup (default <Super>comma, as the real session keeps its own).
#
# The window shares the real home folder (apps, files, the pick history) but reads a
# copy of the dconf database, so a setting changed in it stays out of the real session.

argparse rtl 'language=' 'shortcut=' -- $argv; or exit 2

set -l shortcut '<Super>comma'
if set -q _flag_shortcut
    set shortcut $_flag_shortcut
end

set -l real_config ~/.config
if set -q XDG_CONFIG_HOME
    set real_config $XDG_CONFIG_HOME
end

# The runtime folder is cleared at log out, a fallback for a run killed without its handler.
set -g config (mktemp -d -p $XDG_RUNTIME_DIR kompas-devkit.XXXXXX); or exit 1

function remove_config --on-signal TERM --on-signal INT --on-signal HUP
    rm -rf $config
    exit 1
end

mkdir -p $config/dconf
if test -f $real_config/dconf/user
    cp $real_config/dconf/user $config/dconf/user
end

# NOTE: dconf reads and writes g_get_user_config_dir()/dconf (engine/dconf-engine-source-user.c,
# service/dconf-writer.c, dconf tag 51.0); dbus-run-session's bus passes this on to dconf-service.
set -l run_env XDG_CONFIG_HOME=$config
if set -q _flag_rtl
    set -a run_env CLUTTER_TEXT_DIRECTION=rtl
end
if set -q _flag_language
    set -a run_env LANGUAGE=$_flag_language
end

# The real desktop takes a key it binds before the window sees it, so the window's Kompas
# gets a key of its own, written into the copy on the window's bus.
set -l key /org/gnome/shell/extensions/kompas/kompas-toggle
set -l start 'dconf write $argv[1] $argv[2]; and exec gnome-shell --devkit --wayland'
env $run_env dbus-run-session -- fish -c $start $key "['$shortcut']"
set -l code $status
rm -rf $config
exit $code
