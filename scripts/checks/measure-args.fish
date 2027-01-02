#!/usr/bin/env fish
# Fails when scripts/measure.fish accepts arguments it should refuse. Each case ends before
# any build or shell starts (docs/architecture.md section 13.6).

set -l root (path resolve (status dirname)/../..)
source $root/scripts/lib/selftest.fish
set -g measure $root/scripts/measure.fish

function run_case --argument-names name
    switch $name
        case unknown-size
            fish $measure --size huge 2>/dev/null
        case unknown-flag
            fish $measure --fast 2>/dev/null
        case argument
            fish $measure large 2>/dev/null
    end
end

expect_exits measure-args run_case unknown-size:2 unknown-flag:2 argument:2; or exit 1
echo "measure-args: measure.fish refuses what it does not know"
