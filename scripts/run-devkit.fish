#!/usr/bin/env fish
# Starts a second GNOME Shell in a window, with the Kompas that `make install` put in
# place, so a new build needs no log out (issue #152).
# Usage: scripts/run-devkit.fish [--rtl] [--language <code>]
# --rtl lays the shell out right to left; --language sets LANGUAGE, for example nl.
#
# The window shares the real home folder (apps, files, the pick history) but reads a
# copy of the dconf database, so a setting changed in it stays out of the real session.

argparse rtl 'language=' -- $argv; or exit 2

set -l real_config ~/.config
if set -q XDG_CONFIG_HOME
    set real_config $XDG_CONFIG_HOME
end

set -l config (mktemp -d -t kompas-devkit.XXXXXX); or exit 1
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

env $run_env dbus-run-session -- gnome-shell --devkit --wayland
set -l code $status
rm -rf $config
exit $code
