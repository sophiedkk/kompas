#!/usr/bin/env fish
# Self-test of the harness log reader: feeds kompas_js_error and shutdown_critical sample
# logs and checks that each finds (exit 0) or ignores (exit 1) each error as expected.

set -l root (git rev-parse --show-toplevel)
source $root/scripts/lib/shell-log.fish
source $root/scripts/lib/selftest.fish
set -g tmp (mktemp -d)
set -l ext file:///tmp/tree/data/gnome-shell/extensions

function js_error_case --argument-names name
    kompas_js_error $tmp/$name.log
end

function shutdown_critical_case --argument-names name
    shutdown_critical $tmp/$name.log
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

set -l failed 0
expect_exits shell-log js_error_case stack-only:0 test-extension:0 on-the-line:0 log-extension-error:0 \
    other-extension:1 stack-ended:1 critical-in-kompas:0 critical-in-shell:1 clean:1; or set failed 1

sample $tmp/critical-at-exit.log \
    'GNOME Shell-Message: KOMPAS-TEST DONE' \
    '(gnome-shell:1): Gjs-CRITICAL **: 10:00:00.000: Attempting to call back into JSAPI during the sweeping phase of GC.' \
    'The offending signal was destroy on StEntry 0x1.'
sample $tmp/critical-before-done.log \
    '(gnome-shell:1): Gjs-CRITICAL **: 10:00:00.000: Object MetaInputDeviceNative (0x1), has been already disposed' \
    'GNOME Shell-Message: KOMPAS-TEST DONE'

expect_exits 'shell-log shutdown_critical' shutdown_critical_case critical-at-exit:0 critical-before-done:1 clean:1
or set failed 1

rm -rf $tmp
test $failed -eq 0; and echo "shell-log: all cases pass"
exit $failed
