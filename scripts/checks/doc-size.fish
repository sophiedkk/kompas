#!/usr/bin/env fish
# Fails when a `###` section of docs/architecture.md passes 1,000 words. A section that
# was already over the limit has a cap below, which may only go down: trim the section,
# then lower its cap, and delete the cap once it is under 1,000.
# An argument names another copy of the document, to try the guard on.

set -l root (path resolve (status dirname)/../..)
set -l limit 1000
# TODO(#177): trim these sections under 1,000 words and remove the caps.
set -l caps 5.2:2100 7.1:1250 7.2:1350 9.2:1200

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
        set -l max $limit
        for cap in $argv[3..]
            set -l pair (string split : -- $cap)
            test "$pair[1]" = "$parts[1]"; and set max $pair[2]
        end
        if test $parts[2] -gt $max
            echo "section $parts[1] has $parts[2] words, over its limit of $max" >&2
            set failed 1
        end
    end
    return $failed
end

set -l tmp (mktemp -d)
function cleanup --on-event fish_exit --inherit-variable tmp
    rm -rf $tmp
end

set -l filler (string repeat --count 1001 'word ')
printf '%s\n' '## 1. Top' '### 1.1 Short' 'a few words' >$tmp/good.md
printf '%s\n' '## 1. Top' '### 1.1 Long' "$filler" >$tmp/long.md
printf '%s\n' '### 5.2 Capped' "$filler" "$filler" >$tmp/capped.md
printf '%s\n' '### 5.2 Over the cap' "$filler" "$filler" "$filler" >$tmp/overcap.md
for case in good:0 long:1 capped:0 overcap:1
    set -l name (string split : $case)[1]
    set -l expect (string split : $case)[2]
    check_sizes $tmp/$name.md $limit $caps 2>/dev/null
    set -l got $status
    if test $got -ne $expect
        echo "FAIL doc-size sample $name: expected exit $expect, got $got" >&2
        exit 1
    end
end

set -l file $root/docs/architecture.md
set -q argv[1]; and set file $argv[1]
check_sizes $file $limit $caps; or exit 1
echo "doc-size: every section is within its limit"
