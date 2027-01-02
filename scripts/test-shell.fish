#!/usr/bin/env fish
# Runs Kompas inside a headless GNOME Shell with a throwaway home folder
# (docs/architecture.md section 13.2).
# Usage: scripts/test-shell.fish [--keep] [--no-build] [--screenshots <dir>] [--rtl] [--monitors] [--self-test-cleanup]
# --no-build packs an existing dist/ instead of building it, for CI's Fedora container.
# --screenshots saves popup-dark.png and popup-light.png in <dir> after the checks.
# --rtl starts the session right to left and runs only the checks for that.
# --monitors gives the session a second monitor and runs only the checks for that.
# KOMPAS_TEST_ONLY=<name> runs only the check of that name.
# KOMPAS_TEST_MEASURE=<size> takes the speed measurements in place of the checks
# (scripts/measure.fish).
#
# The script calls itself twice: the outer run builds the tree and watches the
# log, and `--inner` runs inside `dbus-run-session` with the clean environment.

set -g uuid kompas@sophiedkk.github.io
set -g test_uuid kompas-test@local
set -g root (path resolve (path dirname (status filename))/..)
source $root/scripts/lib/shell-log.fish
set -g time_limit 600
if set -q KOMPAS_TEST_TIMEOUT
    set time_limit $KOMPAS_TEST_TIMEOUT
end

# A stand-in for systemd-run, first on the PATH of the whole session, so no check reaches a
# real user manager. For a Kompas script it records its arguments, in one NUL-separated file
# per call named after its process, and then does what a check put in kompas-systemd-run.sh.
# Every other call fails. NOTE: has_systemd in agent/ptyxis-run-context.c (Ptyxis tag 50.1)
# wraps each command in `systemd-run --user --scope` when `systemd-run --version` works, and
# the throwaway session has no user manager, so the failure makes the agent spawn itself.
function install_systemd_run --argument-names tree
    mkdir -p $tree/bin; or return 1
    printf '%s\n' '#!/bin/sh' \
        'case "$*" in *--unit=kompas-script-*) ;; *) exit 1 ;; esac' \
        'calls="$HOME/kompas-systemd-run"' \
        'mkdir -p "$calls"' \
        'printf \'%s\\0\' "$@" >"$calls/.$$" && mv "$calls/.$$" "$calls/$$"' \
        'behaviour="$HOME/kompas-systemd-run.sh"' \
        '[ ! -f "$behaviour" ] || . "$behaviour"' >$tree/bin/systemd-run
    chmod +x $tree/bin/systemd-run
end

# Fails unless scripts can only reach the stand-in and the throwaway bus: a real systemd-run
# or the host's user bus would run a check's script on the developer's own systemd.
function require_throwaway_systemd --argument-names tree
    if test (command -s systemd-run) != $tree/bin/systemd-run
        echo "KOMPAS-TEST FAIL systemd-throwaway: systemd-run is not the stand-in"
        return 1
    end
    if test -z "$DBUS_SESSION_BUS_ADDRESS"; or string match --quiet -- '*/run/user/*' $DBUS_SESSION_BUS_ADDRESS
        echo "KOMPAS-TEST FAIL systemd-throwaway: the session bus is not a throwaway one"
        return 1
    end
    if test "$XDG_RUNTIME_DIR" != $tree/runtime; or test -e $XDG_RUNTIME_DIR/systemd/private
        echo "KOMPAS-TEST FAIL systemd-throwaway: the runtime folder reaches a user manager"
        return 1
    end
end

function install_into_tree --argument-names tree
    gnome-extensions install --force $root/$uuid.shell-extension.zip; or return 1
    cp -r $root/tests/shell/$test_uuid $tree/data/gnome-shell/extensions/; or return 1
    # Two fixtures the clash check enables: one holds Kompas's keystroke in its settings, and
    # one keeps its schema uncompiled, so Kompas cannot read it.
    set -l extensions $tree/data/gnome-shell/extensions
    cp -r $root/tests/shell/kompas-clash@local $root/tests/shell/kompas-unreadable@local $extensions/; or return 1
    glib-compile-schemas --strict $extensions/kompas-clash@local/schemas; or return 1
    mkdir -p $tree/data/applications
    cp $root/tests/shell/kompas-test-app.desktop $root/tests/shell/kompas-hidden-app.desktop \
        $root/tests/shell/kompas-dark-app.desktop $root/tests/shell/kompas-settings-app.desktop \
        $tree/data/applications/
    # The launch app's Exec line needs the tree's absolute path, so it is written here.
    write_desktop $tree/data/applications/kompas-launch-app.desktop 'Kompas Launch App' \
        "Exec=touch $tree/home/kompas-launched"
    install_apps_by_use $tree; or return 1
    install_action_app $tree; or return 1
    install_web_handler $tree; or return 1
    install_file_handler $tree; or return 1
    # The window app runs a Gtk 4 client from the tree; cairo rendering needs no GPU.
    # SingleMainWindow=false lets the shell open a new window of the running client.
    cp $root/tests/shell/kompas-test-window.js $tree/data/; or return 1
    write_desktop $tree/data/applications/local.kompas.TestWindow.desktop 'Kompas Window App' SingleMainWindow=false \
        "Exec=env GSK_RENDERER=cairo GTK_A11Y=none gjs -m $tree/data/kompas-test-window.js"
    # The paste checks paste into a Gtk 4 text field and a terminal; each writes what it got to
    # a file in the throwaway home. `stty raw` hands every byte to cat as it arrives.
    # The keys check builds the preferences' Keyboard group in a Gtk client of its own.
    cp $root/tests/shell/kompas-keys-client.js $tree/data/; or return 1
    # The script preferences checks drive the Scripts group in a Gtk client of its own.
    cp $root/tests/shell/kompas-scripts-client.js $tree/data/; or return 1
    # What the preferences tell a screen reader is read in a Gtk client of its own.
    cp $root/tests/shell/kompas-a11y-client.js $tree/data/; or return 1
    cp $root/tests/shell/kompas-paste-entry.js $tree/data/; or return 1
    write_desktop $tree/data/applications/local.kompas.PasteEntry.desktop 'Kompas Paste Entry' \
        "Exec=env GSK_RENDERER=cairo GTK_A11Y=none gjs -m $tree/data/kompas-paste-entry.js $tree/home/kompas-paste-entry"
    printf '%s\n' 'stty raw -echo' "exec cat >$tree/home/kompas-paste-terminal" >$tree/data/kompas-paste-terminal.sh
    # NOTE: has_systemd in agent/ptyxis-run-context.c (Ptyxis tag 50.1) wraps each command in
    # `systemd-run --user --scope` when `systemd-run --version` works. The throwaway session has
    # no systemd user manager, so a stub that fails makes the agent spawn the command itself.
    # TerminalEmulator makes Kompas paste with Ctrl+Shift+V (docs/architecture.md section 7.2).
    write_desktop $tree/data/applications/local.kompas.PasteTerminal.desktop 'Kompas Paste Terminal' \
        'Categories=System;TerminalEmulator;' \
        "Exec=env PATH="(string join : $PATH)" GSK_RENDERER=cairo GTK_A11Y=none ptyxis --standalone -- sh $tree/data/kompas-paste-terminal.sh"
    # The test extension serves both providers; Kompas reads .ini files from system data dirs only.
    set -l providers $tree/system/gnome-shell/search-providers
    mkdir -p $providers; or return 1
    write_provider $providers/kompas-test-provider.ini kompas-test-app.desktop /local/kompas/TestProvider
    write_provider $providers/kompas-slow-provider.ini kompas-launch-app.desktop /local/kompas/SlowProvider
    # The broken provider answers with a D-Bus error; nothing owns the absent provider's bus name.
    write_desktop $tree/data/applications/kompas-provider-app.desktop 'Kompas Provider App' Exec=true
    write_provider $providers/kompas-broken-provider.ini kompas-provider-app.desktop /local/kompas/BrokenProvider
    write_provider $providers/kompas-absent-provider.ini local.kompas.TestWindow.desktop /local/kompas/AbsentProvider \
        local.kompas.AbsentProvider
    # The Files actions need a provider with the Files desktop id. An invented desktop file stands
    # in for Nautilus, and the provider takes the host's object path for Nautilus, so the first
    # data directory wins and the host's Nautilus never starts (docs/architecture.md section 6.3).
    write_desktop $tree/data/applications/$files_id 'Kompas Files' Exec=true
    write_provider $providers/kompas-files-provider.ini $files_id $files_object_path org.gnome.Nautilus
    # The fake file index (docs/architecture.md section 6.5) and an invented copy of
    # LocalSearch's settings schema, which shadows the host's.
    cp $root/tests/shell/kompas-fake-index.js $tree/data/; or return 1
    mkdir -p $tree/data/glib-2.0/schemas; or return 1
    cp $root/tests/shell/org.freedesktop.Tracker3.Miner.Files.gschema.xml $tree/data/glib-2.0/schemas/; or return 1
    glib-compile-schemas --strict $tree/data/glib-2.0/schemas; or return 1
    # The answer row takes the provider with Calculator's bus name. An invented desktop file and
    # provider file shadow Calculator's, on the host's object path, so the host's Calculator never
    # starts; the test extension owns the bus name (docs/architecture.md section 10.6).
    write_desktop $tree/data/applications/$calculator_id 'Invented Tally' Icon=accessories-calculator Exec=true
    write_provider $providers/kompas-calculator-provider.ini $calculator_id $calculator_object_path \
        org.gnome.Calculator.SearchProvider
end

# Three invented apps for the order by use, with a use counted for two of them.
# NOTE: restore_from_file in src/shell-app-usage.c (GNOME Shell tag 51.2) reads this file when
# the shell starts, and idle_clean_usage keeps a score of 3214 or more however old it is.
function install_apps_by_use --argument-names tree
    for name in Amber Birch Cedar
        write_desktop $tree/data/applications/quillfern-(string lower $name).desktop "Quillfern $name" Exec=true
    end
    mkdir -p $tree/data/gnome-shell; or return 1
    printf '%s\n' '<application-state>' '<context id="">' \
        '<application id="quillfern-birch.desktop" score="6000" last-seen="0"/>' \
        '<application id="quillfern-cedar.desktop" score="9000" last-seen="0"/>' \
        '</context>' '</application-state>' >$tree/data/gnome-shell/application_state
end

# An invented app with actions of its own (docs/architecture.md section 7.5): New Window, a
# private window and nine more. Each action that a check runs creates a file in the home.
function install_action_app --argument-names tree
    set -l ids new-window private-window ledger-1 ledger-2 ledger-3 ledger-4 ledger-5 ledger-6 ledger-7 ledger-8 ledger-9
    set -l groups
    for id in $ids
        set -l name "Open Ledger "(string replace ledger- '' $id)
        test $id = new-window; and set name 'New Window'
        test $id = private-window; and set name 'New Private Window'
        set -a groups "[Desktop Action $id]" "Name=$name" "Exec=touch $tree/home/kompas-action-$id"
    end
    write_desktop $tree/data/applications/vellichor-browser.desktop 'Vellichor Browser' Exec=true \
        'Actions='(string join ';' $ids)';' $groups
end

# The invented app the web search opens (docs/architecture.md section 13.2). It adds each
# argument it gets to a file in the throwaway home, and it is the default for http and https
# before the shell starts, so no check can start a real browser. NoDisplay keeps it out of the
# app results.
function install_web_handler --argument-names tree
    set -l handler $tree/data/kompas-web-handler.sh
    printf '%s\n' '#!/bin/sh' "printf '%s\\n' \"\$@\" >>$tree/home/kompas-web-opened" >$handler
    chmod +x $handler; or return 1
    write_desktop $tree/data/applications/kompas-web-handler.desktop 'Kompas Web Handler' NoDisplay=true \
        'MimeType=x-scheme-handler/http;x-scheme-handler/https;' "Exec=$handler %u"
    mkdir -p $tree/config; or return 1
    printf '%s\n' '[Default Applications]' x-scheme-handler/http=kompas-web-handler.desktop \
        x-scheme-handler/https=kompas-web-handler.desktop >$tree/config/mimeapps.list
end

# The invented app that opens files and folders, as the web handler opens addresses: a typed path
# opens with it (docs/architecture.md section 10.16), so no check starts a real app. It is the
# default for each type a check opens.
function install_file_handler --argument-names tree
    set -l handler $tree/data/kompas-file-handler.sh
    printf '%s\n' '#!/bin/sh' "printf '%s\\n' \"\$@\" >>$tree/home/kompas-file-opened" >$handler
    chmod +x $handler; or return 1
    set -l types inode/directory text/plain application/x-shellscript
    write_desktop $tree/data/applications/kompas-file-handler.desktop 'Kompas File Handler' NoDisplay=true \
        'MimeType='(string join ';' $types)';' "Exec=$handler %u"
    for type in $types
        echo $type=kompas-file-handler.desktop >>$tree/config/mimeapps.list
    end
end

set -g files_id org.gnome.Nautilus.desktop
set -g calculator_id org.gnome.Calculator.desktop

# Reads the host's provider files once. It sets host_provider_ids to their desktop ids, and
# files_object_path and calculator_object_path to the object paths of the host's Files and
# Calculator providers.
function scan_host_providers
    set -g host_provider_ids
    set -g files_object_path /org/gnome/Nautilus/SearchProvider
    set -g calculator_object_path /org/gnome/Calculator/SearchProvider
    set -l found_files 0
    set -l found_calculator 0
    for file in /usr/local/share/gnome-shell/search-providers/*.ini /usr/share/gnome-shell/search-providers/*.ini
        set -l id (string replace --regex --filter '^DesktopId=(.*)$' '$1' <$file)
        set -a host_provider_ids $id
        set -l object_path (string replace --regex --filter '^ObjectPath=(.*)$' '$1' <$file)
        if test $found_files -eq 0; and test "$id" = $files_id
            set found_files 1
            set files_object_path $object_path
        else if test $found_calculator -eq 0; and test "$id" = $calculator_id
            set found_calculator 1
            set calculator_object_path $object_path
        end
    end
end

function write_desktop --argument-names file name
    printf '%s\n' '[Desktop Entry]' Type=Application "Name=$name" $argv[3..] >$file
end

function write_provider --argument-names file desktop_id object_path bus_name
    test -n "$bus_name"; or set bus_name local.kompas.TestProvider
    printf '%s\n' '[Shell Search Provider]' DesktopId=$desktop_id BusName=$bus_name \
        ObjectPath=$object_path Version=2 AutoStart=false >$file
end

# The host's providers would start host apps in the throwaway session, so they are disabled.
function disable_host_providers
    # The invented Files and Calculator providers shadow the host's and keep their desktop ids.
    set -l ids (string match --invert -- $files_id $host_provider_ids | string match --invert -- $calculator_id)
    test (count $ids) -gt 0; or return 0
    set -l list (printf "'%s'," $ids | string trim --right --chars ,)
    gsettings set org.gnome.desktop.search-providers disabled "[$list]"
end

# NOTE: g_dbus_address_get_for_bus_sync (gio/gdbusaddress.c, GLib tag 2.90.2) takes the system
# bus from this variable, so the shell, and the services the bus activates, never reach the
# host's NetworkManager or BlueZ (docs/architecture.md section 10.5).
function use_throwaway_system_bus
    test -n "$DBUS_SESSION_BUS_ADDRESS"; or return 1
    set -gx DBUS_SYSTEM_BUS_ADDRESS $DBUS_SESSION_BUS_ADDRESS
    gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
        --method org.freedesktop.DBus.UpdateActivationEnvironment \
        "{'DBUS_SYSTEM_BUS_ADDRESS': '$DBUS_SYSTEM_BUS_ADDRESS'}" >/dev/null
end

function run_inner --argument-names tree
    install_systemd_run $tree; or return 1
    require_throwaway_systemd $tree; or return 1
    use_throwaway_system_bus; or return 1
    scan_host_providers
    install_into_tree $tree; or return 1
    # Kompas comes first, so disabling it re-enables the test extension afterwards.
    gsettings set org.gnome.shell enabled-extensions "['$uuid', '$test_uuid']"; or return 1
    disable_host_providers; or return 1
    if set -q KOMPAS_TEST_MONITORS
        # A new virtual pointer's first motion lands at y 0, where a hot corner would open the
        # overview (docs/architecture.md section 13.2).
        gsettings set org.gnome.desktop.interface enable-hot-corners false; or return 1
    end
    # The throwaway home is a first install, so Kompas would show its notification over the
    # checks. The welcome checks reset the key (docs/architecture.md section 4.8).
    gsettings --schemadir $tree/data/gnome-shell/extensions/$uuid/schemas \
        set org.gnome.shell.extensions.kompas welcome-shown true; or return 1
    # In the foreground, because fish's `wait` returns 0 for a job a signal killed.
    # NOTE: add_virtual_monitor_cb in src/core/meta-context-main.c (Mutter tag 51.2) adds one
    # monitor for each --virtual-monitor, to the right of the one before.
    set -l second_monitor
    if set -q KOMPAS_TEST_MONITORS
        set second_monitor --virtual-monitor 800x600
    end
    fish --no-config -c 'echo $fish_pid >$argv[1]
        exec gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800 $argv[2..]' $tree/shell.pid $second_monitor
    echo $status >$tree/shell.status
end

# How the shell ended, from the status fish gives: 128 plus the signal number after a signal.
function shell_end --argument-names shell_status
    if test -z "$shell_status"
        echo "the shell left no exit status"
    else if test $shell_status -gt 128
        echo "the shell was killed by SIG"(kill -l (math $shell_status - 128))
    else
        echo "the shell exited with status $shell_status"
    end
end

function build_zip
    if test -n "$no_build"
        make -C $root pack
        return
    end
    if set -q VOLUME
        make -C $root zip VOLUME=$VOLUME
    else
        make -C $root zip
    end
end

function stop_pid --argument-names pid
    if test -n "$pid"; and test -d /proc/$pid
        kill $pid
        for i in (seq 50)
            test -d /proc/$pid; or return 0
            sleep 0.1
        end
        kill -KILL $pid
    end
end

# Every process of the throwaway session carries the tree's runtime folder in its environment,
# including services the shell activated that outlive dbus-run-session after a crash.
function tree_pids
    for dir in /proc/*
        set -l pid (path basename $dir)
        string match --quiet --regex -- '^\d+$' $pid; or continue
        test $pid = $fish_pid; and continue
        grep --quiet --null-data --fixed-strings --line-regexp -- XDG_RUNTIME_DIR=$tree/runtime $dir/environ 2>/dev/null
        and echo $pid
    end
end

function tree_mounts
    string split ' ' -f 2 </proc/self/mounts | string match -- "$tree/*"
end

function unmount --argument-names target
    if command -q fusermount3
        fusermount3 -u -z $target 2>/dev/null; and return
    end
    umount -l $target 2>/dev/null
end

# Stops the session, lifts its FUSE mounts (gvfs, the document portal) and removes the tree.
function clean_tree
    stop_pid $shell_pid
    stop_pid $runner_pid
    for pid in (tree_pids)
        stop_pid $pid
    end
    for target in (tree_mounts | sort -r)
        unmount $target
    end
    rm -rf $tree
end

# Waits up to ten seconds for the runner to exit.
function wait_for_runner_exit
    for i in (seq 100)
        test -d /proc/$runner_pid; or return 0
        sleep 0.1
    end
end

function log_has --argument-names pattern
    string match --regex --ignore-case --quiet -- $pattern <$log
end

function problems
    set -l found 0
    if log_has 'KOMPAS-TEST FAIL'
        echo "a check failed" >&2
        set found 1
    end
    if not log_has 'KOMPAS-TEST DONE'
        if test -n "$timed_out"
            echo "no KOMPAS-TEST DONE line: the run hit the time limit of $time_limit seconds" >&2
        else
            echo "no KOMPAS-TEST DONE line: "(shell_end (cat $tree/shell.status 2>/dev/null)) >&2
        end
        set found 1
    end
    if log_has 'Clutter:ERROR|Bail out'
        echo "Clutter:ERROR or Bail out in the log" >&2
        set found 1
    end
    if kompas_js_error $log
        echo "JS error from Kompas or the test extension in the log" >&2
        set found 1
    end
    if shutdown_critical $log
        echo "Gjs-CRITICAL after KOMPAS-TEST DONE, while the shell exited" >&2
        set found 1
    end
    return $found
end

if test "$argv[1]" = --inner
    run_inner $argv[2]
    exit
end

argparse keep no-build rtl monitors screenshots= self-test-cleanup -- $argv; or exit 2
set -g keep_tree (set -q _flag_keep; and echo 1)
set -g self_test_cleanup (set -q _flag_self_test_cleanup; and echo 1)
set -g no_build (set -q _flag_no_build; and echo 1)
# Passed through env -i only when given, so a plain run sees no such variable.
set -g screenshot_env
if set -q _flag_screenshots
    set -l dir (path resolve -- $_flag_screenshots)
    mkdir -p $dir; or exit 2
    set screenshot_env KOMPAS_TEST_SCREENSHOTS=$dir
end
set -g direction_env
if set -q _flag_rtl
    # The second one picks the checks, so they fail when the first one has no effect.
    set direction_env CLUTTER_TEXT_DIRECTION=rtl KOMPAS_TEST_RTL=1
end
set -g monitor_env
if set -q _flag_monitors
    set monitor_env KOMPAS_TEST_MONITORS=1
end
set -g only_env
if set -q KOMPAS_TEST_ONLY
    set only_env KOMPAS_TEST_ONLY=$KOMPAS_TEST_ONLY
end
set -g measure_env
if set -q KOMPAS_TEST_MEASURE
    # Cogl then logs the GL renderer, which the measurement reads from the log.
    set measure_env KOMPAS_TEST_MEASURE=$KOMPAS_TEST_MEASURE COGL_DEBUG=winsys
end

build_zip; or begin
    echo "make zip failed" >&2
    exit 1
end

set -g tree (mktemp -d -t kompas-test.XXXXXX)
set -g log $tree/shell.log
set -g shell_pid
set -g runner_pid

function cleanup --on-event fish_exit
    if test -n "$keep_tree"
        stop_pid $shell_pid
        stop_pid $runner_pid
        echo "kept $tree"
    else
        clean_tree
    end
end

mkdir -p $tree/home $tree/config $tree/data/gnome-shell/extensions $tree/cache $tree/runtime $tree/system
chmod 700 $tree/runtime
# The bus reads service files from XDG_DATA_HOME first, so these keep it from starting the
# host's LocalSearch (docs/architecture.md section 6.5).
mkdir -p $tree/data/dbus-1/services
for name in org.freedesktop.LocalSearch3 org.freedesktop.Tracker3.Miner.Files
    printf '%s\n' '[D-BUS Service]' Name=$name Exec=/bin/false >$tree/data/dbus-1/services/$name.service
end
touch $log

# NOTE: _maybeShutdown in js/dbusServices/dbusService.js (GNOME Shell tag 51.2) quits an idle
# service about 2 s after its last window closes, and a call that arrives while it quits is
# lost. This variable keeps the preferences service running between checks.
env -i HOME=$tree/home XDG_CONFIG_HOME=$tree/config XDG_DATA_HOME=$tree/data \
    XDG_CACHE_HOME=$tree/cache XDG_RUNTIME_DIR=$tree/runtime \
    SHELL_DBUS_PERSIST=1 \
    XDG_DATA_DIRS=$tree/system:/usr/local/share:/usr/share \
    PATH=(string join : $tree/bin $PATH) LANG=C.UTF-8 KOMPAS_TEST_LOG=$log $screenshot_env $direction_env $monitor_env $only_env $measure_env \
    dbus-run-session -- fish (status filename) --inner $tree >$log 2>&1 &
set runner_pid $last_pid

# Ends the shell the way a crash does once the first check passed, then requires the cleanup
# to leave no process and no path of the tree behind.
if test -n "$self_test_cleanup"
    set -l waited 0
    while not log_has 'KOMPAS-TEST PASS'
        if test $waited -ge (math $time_limit x 2); or not test -d /proc/$runner_pid
            echo "self-test-cleanup: no check passed before the shell ended" >&2
            exit 1
        end
        sleep 0.5
        set waited (math $waited + 1)
    end
    # A detached process of the session, as a crash left the reparented runner behind.
    setsid env XDG_RUNTIME_DIR=$tree/runtime sleep 600 </dev/null >/dev/null 2>&1 &
    disown
    set shell_pid (cat $tree/shell.pid)
    kill -KILL $shell_pid
    wait_for_runner_exit
    clean_tree
    set -l left (tree_pids) (tree_mounts)
    if test -e $tree; or set -q left[1]
        echo "self-test-cleanup: left behind: $tree $left" >&2
        exit 1
    end
    echo "self-test-cleanup: the tree and its session are gone"
    exit 0
end

set -l waited 0
while test $waited -lt (math $time_limit x 2)
    log_has 'KOMPAS-TEST DONE|Clutter:ERROR|Bail out|JS ERROR.*kompas|Extension kompas[^:]*: '; and break
    test -d /proc/$runner_pid; or break
    sleep 0.5
    set waited (math $waited + 1)
end
set -g timed_out (test $waited -ge (math $time_limit x 2); and echo 1)
if test -f $tree/shell.pid
    set shell_pid (cat $tree/shell.pid)
end
stop_pid $shell_pid
wait_for_runner_exit

string match --regex -- '^.*KOMPAS-TEST.*$' <$log
if problems
    exit 0
end
echo "--- last 40 log lines ---" >&2
tail -n 40 $log >&2
exit 1
