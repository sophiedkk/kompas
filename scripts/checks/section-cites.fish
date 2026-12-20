#!/usr/bin/env fish
# Fails when code or tests cite a `section N.M` (or `section N`) that docs/architecture.md has
# no heading for. The guards under scripts/checks hold invented citations for their own
# self-tests, so they are skipped. An argument names the repository root to scan.

set -l root (path resolve (status dirname)/../..)
set -l number '[0-9]+(\.[0-9]+)?'

# Prints one line per citation of a missing section and returns 1 if there is one.
function check_cites --argument-names root architecture number
    set -l sections (string replace --regex --filter '^##+ (\d+(?:\.\d+)?)\.? .*$' '$1' <$architecture)
    set -l targets
    for name in src tests scripts stylesheet.css schemas
        test -e $root/$name; and set -a targets $root/$name
    end
    set -l failed 0
    for hit in (grep -rIno -iE "sections? $number(,? (and|or) $number)*" $targets)
        set -l parts (string split --max 2 : -- $hit)
        string match --quiet -- '*/scripts/checks/*' $parts[1]; and continue
        for cited in (string match --regex --all -- '\d+(?:\.\d+)?' $parts[3])
            if not contains -- $cited $sections
                echo "$parts[1]:$parts[2] cites section $cited, which docs/architecture.md lacks" >&2
                set failed 1
            end
        end
    end
    return $failed
end

set -l tmp (mktemp -d)
function cleanup --on-event fish_exit --inherit-variable tmp
    rm -rf $tmp
end

printf '%s\n' '## 5. Popup' '### 5.4 Shortcut' '## 13. Testing' >$tmp/architecture.md
for case in good:0 missing:1 missing-list:1 missing-top:1
    set -l name (string split : $case)[1]
    set -l expect (string split : $case)[2]
    mkdir -p $tmp/$name/src
    switch $name
        case good
            echo '// NOTE: see section 5.4, and sections 5 and 13.' >$tmp/$name/src/a.ts
        case missing
            echo '// NOTE: see section 5.9.' >$tmp/$name/src/a.ts
        case missing-list
            echo '// NOTE: see sections 5.4 and 6.1.' >$tmp/$name/src/a.ts
        case missing-top
            echo '// NOTE: see section 7.' >$tmp/$name/src/a.ts
    end
    check_cites $tmp/$name $tmp/architecture.md $number 2>/dev/null
    set -l got $status
    if test $got -ne $expect
        echo "FAIL section-cites sample $name: expected exit $expect, got $got" >&2
        exit 1
    end
end

set -q argv[1]; and set root $argv[1]
check_cites $root $root/docs/architecture.md $number; or exit 1
echo "section-cites: every cited section exists"
