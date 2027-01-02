#!/usr/bin/env fish
# Fails when a folder holds a link, or a name that a shell could read as more than a name.
# Usage: check-dist.fish <folder>
# NOTE: docs/architecture.md section 12.4: a build package can write any name into dist/, and
# `make pack` puts these names on a command line of the host.

if not test -d "$argv[1]"
    echo "no folder: $argv[1]" >&2
    exit 1
end
set -l odd (LC_ALL=C find $argv[1] -mindepth 1 \( -type l -o -not -name '[A-Za-z0-9]*' -o -name '*[!A-Za-z0-9._-]*' \) -print0 | string split0)
for path in $odd
    echo "not packed, an odd name or a link: "(string escape -- $path) >&2
end
test (count $odd) -eq 0
