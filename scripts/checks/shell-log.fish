#!/usr/bin/env fish
# Self-test of the harness log reader: feeds kompas_js_error and shutdown_critical sample
# logs and checks that each finds (exit 0) or ignores (exit 1) each error as expected.

set -l root (git rev-parse --show-toplevel)
source $root/scripts/lib/shell-log.fish
set -l tmp (mktemp -d)
set -l failed 0
set -l ext file:///tmp/tree/data/gnome-shell/extensions

function sample --argument-names file
    printf '%s\n' $argv[2..] >$file
end

sample $tmp/stack-only.log \
    '(gnome-shell:1): Gjs-CRITICAL **: 10:00:00.000: JS ERROR: TypeError: missing is null' \
    "_onKey@$ext/kompas@sophiedkk.github.io/popup.js:12:5" \
    '@resource:///org/gnome/shell/ui/init.js:20:20'
sample $tmp/test-extension.log \
    'JS ERROR: TypeError: missing is null' \
    "probe@$ext/kompas-test@local/extension.js:1:1"
sample $tmp/on-the-line.log \
    'JS ERROR: Extension kompas@sophiedkk.github.io: Error: refused'
sample $tmp/log-extension-error.log \
    'Extension kompas@sophiedkk.github.io: Error: refused'
sample $tmp/other-extension.log \
    'JS ERROR: TypeError: missing is null' \
    "_onKey@$ext/other@example.org/extension.js:12:5" \
    'GNOME Shell-Message: KOMPAS-TEST PASS app-search'
sample $tmp/stack-ended.log \
    'JS ERROR: TypeError: missing is null' \
    '@resource:///org/gnome/shell/ui/init.js:20:20' \
    'GNOME Shell-Message: loaded /extensions/kompas@sophiedkk.github.io/x.js:1:1 later'
sample $tmp/critical-in-kompas.log \
    '(gnome-shell:1): Gjs-CRITICAL **: 10:00:00.000: Object MetaInputDeviceNative (0x1), has been already disposed' \
    '== Stack trace for context 0x2 ==' \
    "#0   3 i   $ext/kompas-test@local/extension.js:270 (4 @ 3)"
sample $tmp/critical-in-shell.log \
    '(gnome-shell:1): Gjs-CRITICAL **: 10:00:00.000: Object MetaInputDeviceNative (0x1), has been already disposed' \
    '== Stack trace for context 0x2 ==' \
    '#0   3 i   resource:///org/gnome/shell/ui/keyboard.js:936 (4 @ 3)' \
    '#1   5 i   resource:///org/gnome/shell/ui/init.js:20 (6 @ 48)'
sample $tmp/clean.log \
    'GNOME Shell-Message: KOMPAS-TEST PASS app-search' \
    'GNOME Shell-Message: KOMPAS-TEST DONE'

for case in stack-only:0 test-extension:0 on-the-line:0 log-extension-error:0 other-extension:1 stack-ended:1 critical-in-kompas:0 critical-in-shell:1 clean:1
    set -l name (string split : $case)[1]
    set -l expect (string split : $case)[2]
    kompas_js_error $tmp/$name.log
    set -l got $status
    if test $got -ne $expect
        echo "FAIL shell-log $name: expected exit $expect, got $got" >&2
        set failed 1
    end
end

sample $tmp/critical-at-exit.log \
    'GNOME Shell-Message: KOMPAS-TEST DONE' \
    '(gnome-shell:1): Gjs-CRITICAL **: 10:00:00.000: Attempting to call back into JSAPI during the sweeping phase of GC.' \
    'The offending signal was destroy on StEntry 0x1.'
sample $tmp/critical-before-done.log \
    '(gnome-shell:1): Gjs-CRITICAL **: 10:00:00.000: Object MetaInputDeviceNative (0x1), has been already disposed' \
    'GNOME Shell-Message: KOMPAS-TEST DONE'

for case in critical-at-exit:0 critical-before-done:1 clean:1
    set -l name (string split : $case)[1]
    set -l expect (string split : $case)[2]
    shutdown_critical $tmp/$name.log
    set -l got $status
    if test $got -ne $expect
        echo "FAIL shell-log shutdown_critical $name: expected exit $expect, got $got" >&2
        set failed 1
    end
end

rm -rf $tmp
test $failed -eq 0; and echo "shell-log: all cases pass"
exit $failed
