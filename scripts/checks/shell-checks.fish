#!/usr/bin/env fish
# Fails when a check of the shell test extension shares its name with another check, or when
# the function a check runs has no leading comment that cites an existing section of
# docs/architecture.md (section 13.2). A check is a `['name', function]` pair in a file of
# tests/shell/kompas-test@local. It also fails when a file other than extension.js imports from
# a `*-checks.js` file: what two topics share lives in a helper module, so a topic can change
# alone (no specification governs this: our own design). Sample cases run first, so a parser
# that finds nothing fails.

set -l root (path resolve (status dirname)/../..)
source $root/scripts/lib/selftest.fish

# Prints one line per problem and returns 1 if there is one.
function check_dir --argument-names dir architecture
    set -l sections (string replace --regex --filter '^##+ (\d+(?:\.\d+)?)\.? .*$' '$1' <$architecture)
    set -l names
    set -l failed 0
    for file in $dir/*.js
        set -l lines (cat $file)
        set -l functions
        set -l function_lines
        if test (path basename $file) != extension.js
            for source in (string match --regex --all --groups-only -- '(?:from|import)\s*\(?\s*[\'"]\./([\w-]+-checks\.js)' $lines)
                echo "$file: imports from $source; move what it needs into a helper module" >&2
                set failed 1
            end
        end
        for i in (seq (count $lines))
            set -l declared (string match --regex --groups-only -- '^(?:async )?function (\w+)\(' $lines[$i])
            and set -a functions $declared
            and set -a function_lines $i
        end
        for line in $lines
            for pair in (string match --regex --all -- "\['[a-z0-9-]+', \w+\]" $line)
                set -l name (string replace --regex -- "^\['([a-z0-9-]+)'.*" '$1' $pair)
                set -l run (string replace --regex -- '^.*, (\w+)\]$' '$1' $pair)
                if contains -- $name $names
                    echo "$file: the check name $name is taken" >&2
                    set failed 1
                end
                set -a names $name
                set -l index (contains --index -- $run $functions)
                if test -z "$index"
                    echo "$file: $name runs $run, which this file does not declare" >&2
                    set failed 1
                    continue
                end
                set -l comment
                set -l above (math $function_lines[$index] - 1)
                while test $above -ge 1; and string match --quiet --regex -- '^\s*//' $lines[$above]
                    set -p comment $lines[$above]
                    set above (math $above - 1)
                end
                set -l cited (string match --regex --all --groups-only -- '[Ss]ection (\d+(?:\.\d+)?)' $comment)
                if not set -q cited[1]
                    echo "$file: $run ($name) has no leading comment that cites a section" >&2
                    set failed 1
                end
                for section in $cited
                    if not contains -- $section $sections
                        echo "$file: $run ($name) cites section $section, which docs/architecture.md lacks" >&2
                        set failed 1
                    end
                end
            end
        end
    end
    if not set -q names[1]
        echo "$dir: no checks found" >&2
        set failed 1
    end
    return $failed
end

set -g tmp (mktemp -d)
function cleanup --on-event fish_exit --inherit-variable tmp
    rm -rf $tmp
end

sample $tmp/architecture.md '## 5. Popup' '### 5.4 Shortcut' '### 13.2 Harness'
set -g good '// Section 5.4: the reason.' 'async function alpha() {}' '' '// Why, for section 13.2.' '// More of the reason.' 'function beta() {}'

function check_sample --argument-names name
    mkdir $tmp/$name
    switch $name
        case good
            sample $tmp/$name/one.js $good "export const checks = [['alpha', alpha], ['beta', beta]];"
        case duplicate
            sample $tmp/$name/one.js $good 'export const checks = [' "    ['alpha', alpha]," '];'
            sample $tmp/$name/two.js $good "export const checks = [['beta', beta], ['alpha', beta]];"
        case uncommented
            sample $tmp/$name/one.js 'async function alpha() {}' "export const checks = [['alpha', alpha]];"
        case unknown-section
            sample $tmp/$name/one.js '// Section 9.9.' 'async function alpha() {}' "export const checks = [['alpha', alpha]];"
        case undeclared
            sample $tmp/$name/one.js $good "export const checks = [['gamma', gamma]];"
        case empty
            sample $tmp/$name/one.js $good
        case imports-a-check
            sample $tmp/$name/one-checks.js $good "export const checks = [['alpha', alpha]];"
            sample $tmp/$name/two-checks.js "import { alpha } from './one-checks.js';"
        case imports-in-a-helper
            sample $tmp/$name/one-checks.js $good "export const checks = [['alpha', alpha]];"
            sample $tmp/$name/two-helpers.js '} from \'./one-checks.js\';'
        case extension
            sample $tmp/$name/one-checks.js $good "export const checks = [['alpha', alpha]];"
            sample $tmp/$name/extension.js "import { checks } from './one-checks.js';"
    end
    check_dir $tmp/$name $tmp/architecture.md 2>/dev/null
end

expect_exits 'shell-checks sample' check_sample good:0 duplicate:1 uncommented:1 unknown-section:1 undeclared:1 empty:1 imports-a-check:1 imports-in-a-helper:1 extension:0
or exit 1

# An argument names another folder of checks, as a copy to try the guard on.
set -l dir $root/tests/shell/kompas-test@local
set -q argv[1]; and set dir $argv[1]
check_dir $dir $root/docs/architecture.md; or exit 1
echo "shell-checks: names unique, every check cites a section, no check file is imported"
