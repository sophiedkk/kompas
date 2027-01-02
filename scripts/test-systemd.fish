#!/usr/bin/env fish
# Runs Kompas's scripts on a real systemd user manager, in a Podman container with systemd as
# its init (docs/architecture.md section 13.4). The fork bomb and the memory hog run only in
# that container, under its own limits. CI does not run it.
# Usage: scripts/test-systemd.fish (after `make build`)

set -g root (path resolve (path dirname (status filename))/..)
set -g image localhost/kompas-systemd-test
set -g container kompas-systemd-test-$fish_pid
set -g memory 3g
set -g pids 6000
set -g failed 0

function cleanup --on-event fish_exit
    podman rm --force --time 5 $container >/dev/null 2>&1
end

function fail --argument-names message
    echo "SYSTEMD-TEST FAIL $message"
    set -g failed 1
end

function as_root
    timeout 60 podman exec $container $argv
end

# The checks of systemd-check.js run as the container's own user, against its user manager.
function as_user
    timeout 300 podman exec --user kompas --workdir /home/kompas \
        --env XDG_RUNTIME_DIR=/run/user/1000 \
        --env DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus \
        --env HOME=/home/kompas $container $argv
end

# Waits up to 30 s until `argv` succeeds.
function wait_until
    for i in (seq 60)
        $argv >/dev/null 2>&1; and return 0
        sleep 0.5
    end
    return 1
end

# The limits are tried with something harmless before anything that needs them: a few sleeps
# past a low process limit, and an allocation past a low memory limit.
function limits_hold
    set -l few (timeout 120 podman run --rm --pids-limit=30 $image \
        sh -c '(for i in $(seq 60); do sleep 1 & done) 2>/dev/null
        while read -r line; do echo "$line"; done </sys/fs/cgroup/pids.events' 2>/dev/null)
    if not string match --quiet --regex -- 'max [1-9]' $few
        fail "the process limit of a container does not hold"
        return 1
    end
    timeout 120 podman run --rm --memory=64m --memory-swap=64m $image \
        sh -c 'head -c 256m /dev/zero | tail >/dev/null' >/dev/null 2>&1
    if test $status -eq 0
        fail "the memory limit of a container does not hold"
        return 1
    end
end

if not test -f $root/dist/script-copy.js
    echo "no dist/: run make build first" >&2
    exit 2
end
set -l started (date +%s)
timeout 600 podman build --quiet --tag $image $root/scripts/systemd-test >/dev/null; or exit 2
limits_hold; or exit 1

timeout 120 podman run --detach --name $container --systemd=always --memory=$memory \
    --memory-swap=$memory --pids-limit=$pids --cpus=2 $image >/dev/null; or exit 2
as_root mkdir -p /kompas; or exit 2
timeout 60 podman cp $root/dist $container:/kompas/dist; or exit 2
timeout 60 podman cp $root/scripts/systemd-test/systemd-check.js $container:/kompas/; or exit 2

set -l got (as_root cat /sys/fs/cgroup/memory.max /sys/fs/cgroup/pids.max)
if test "$got" != "3221225472 $pids"
    fail "the container has the limits $got"
    exit 1
end

# NOTE: loginctl(1): with lingering the user manager starts without a login.
wait_until as_root systemctl is-active dbus.socket multi-user.target; or begin
    fail "systemd did not start in the container"
    exit 1
end
as_root loginctl enable-linger kompas; or exit 2
wait_until as_user systemd-run --user --quiet --wait true; or begin
    fail "the user manager did not start"
    exit 1
end

as_user gjs -m /kompas/systemd-check.js all; or set -g failed 1

# A logout: logind stops the user manager of the container's user, and its units with it.
as_user gjs -m /kompas/systemd-check.js logout; or fail logout-start
if not wait_until as_root pgrep -u kompas -f 'sleep 4242'
    fail "logout: the script did not run"
end
as_root loginctl terminate-user kompas; or fail "logout: terminate-user failed"
if not wait_until as_root sh -c '! pgrep -u kompas -f "sleep 4242"'
    fail "logout: the script still runs"
else
    echo "SYSTEMD-TEST PASS logout-stops-a-script"
end

echo "took "(math (date +%s) - $started)" s"
if test $failed -eq 0
    echo "SYSTEMD-TEST DONE"
end
exit $failed
