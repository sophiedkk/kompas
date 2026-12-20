# Helpers for the self-tests of the guards in scripts/checks/. Sourced by those guards.

# Writes the lines after the first argument to the file named by it.
function sample --argument-names file
    printf '%s\n' $argv[2..] >$file
end

# Runs `<runner> <name>` for each `name:expected-exit` case and prints one FAIL line to stderr
# for each case whose exit status differs. Returns 1 when any case failed.
function expect_exits --argument-names label runner
    set -l failed 0
    for case in $argv[3..]
        set -l name (string split : $case)[1]
        set -l expect (string split : $case)[2]
        $runner $name
        set -l got $status
        if test $got -ne $expect
            echo "FAIL $label $name: expected exit $expect, got $got" >&2
            set failed 1
        end
    end
    return $failed
end
