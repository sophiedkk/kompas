#!/usr/bin/env fish
# Fails when a `###` section of docs/architecture.md passes 1,000 words.
# An argument names another copy of the document, to try the guard on.

set -l root (path resolve (status dirname)/../..)
source $root/scripts/lib/selftest.fish
set -g limit 1000

# Prints the words of each section as "<number> <words>" lines.
function section_words --argument-names file
    set -l number
    set -l words 0
    for line in (cat $file)
        set -l heading (string match --regex --groups-only -- '^##+ (\d+(?:\.\d+)?)\.? ' $line)
        if set -q heading[1]
            test -n "$number"; and echo "$number $words"
            set number $heading[1]
            set words 0
        else if test -n "$number"
            set words (math $words + (count (string split --no-empty -- ' ' $line)))
        end
    end
    test -n "$number"; and echo "$number $words"
end

# Prints one line per section over its limit and returns 1 if there is one.
function check_sizes --argument-names file limit
    set -l failed 0
    for entry in (section_words $file)
        set -l parts (string split ' ' -- $entry)
        if test $parts[2] -gt $limit
            echo "section $parts[1] has $parts[2] words, over its limit of $limit" >&2
            set failed 1
        end
    end
    return $failed
end

set -g tmp (mktemp -d)
function cleanup --on-event fish_exit --inherit-variable tmp
    rm -rf $tmp
end

set -l filler (string repeat --count 1001 'word ')
printf '%s\n' '## 1. Top' '### 1.1 Short' 'a few words' >$tmp/good.md
printf '%s\n' '## 1. Top' '### 1.1 Long' "$filler" >$tmp/long.md
function check_sample --argument-names name
    check_sizes $tmp/$name.md $limit 2>/dev/null
end

expect_exits 'doc-size sample' check_sample good:0 long:1; or exit 1

set -l file $root/docs/architecture.md
set -q argv[1]; and set file $argv[1]
check_sizes $file $limit; or exit 1
echo "doc-size: every section is within its limit"
