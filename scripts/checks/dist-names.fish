#!/usr/bin/env fish
# Tries scripts/check-dist.fish on folders with good and bad names.

set -l root (path resolve (status dirname)/../..)
source $root/scripts/lib/selftest.fish
set -g checker $root/scripts/check-dist.fish
set -g folder (mktemp -d)

function run_case --argument-names name
    fish $checker $folder/$name 2>/dev/null
end

mkdir -p $folder/{good/lib,command,nested/lib,newline,dash,link}
touch $folder/good/{extension.js,lib/a-b_c.js} $folder/command/'x;id;#.js' $folder/nested/lib/'$(id).js'
touch $folder/newline/a\nb.js $folder/dash/--out-dir.js
ln -s /invented $folder/link/a.js

expect_exits dist-names run_case good:0 command:1 nested:1 newline:1 dash:1 link:1 missing:1
set -l result $status
rm -r $folder
exit $result
