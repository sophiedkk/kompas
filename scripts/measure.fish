#!/usr/bin/env fish
# Measures Kompas's speed and memory in the headless harness and prints a table
# (docs/architecture.md section 13.6). It judges no number, and CI does not run it.
# Usage: scripts/measure.fish [--size typical|large] [--no-build]
# KOMPAS_TEST_ONLY=<name> takes one measurement (tests/shell/kompas-test@local/measure.js).

set -l root (path resolve (path dirname (status filename))/..)
argparse 'size=' no-build -- $argv; or exit 2
if set -q argv[1]
    echo "measure: unexpected argument: $argv[1]" >&2
    exit 2
end
set -l size typical
set -q _flag_size; and set size $_flag_size
if not contains -- $size typical large
    echo "measure: --size is typical or large, not $size" >&2
    exit 2
end

# A large run opens the popup about 1,500 times.
set -l limit 1800
set -q KOMPAS_TEST_TIMEOUT; and set limit $KOMPAS_TEST_TIMEOUT
set -l output (env KOMPAS_TEST_MEASURE=$size KOMPAS_TEST_TIMEOUT=$limit fish $root/scripts/test-shell.fish $_flag_no_build)
set -l result $status

# Prints the fields of each line of one kind in the columns of `format`.
function rows --argument-names kind format
    for found in (string match --regex --groups-only -- "KOMPAS-TEST $kind\|(.*)\$" $argv[3..])
        printf "$format\n" (string split '|' -- $found)
    end
end

rows MEASURE-INFO '%-40s %s' $output
echo
printf '%-52s %9s %9s %9s\n' 'time in ms, 50 runs each' median p95 max
rows MEASURE '%-52s %9s %9s %9s' $output
echo
printf '%-52s %9s %9s %12s\n' memory 'RSS MiB' actors 'heap things'
rows MEASURE-MEM '%-52s %9s %9s %12s' $output
if test $result -ne 0
    string match --regex -- 'KOMPAS-TEST FAIL.*$' $output >&2
    echo "measure: the run failed, so the tables are not complete" >&2
    exit 1
end
