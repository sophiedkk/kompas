#!/usr/bin/env fish
# Checks the syntax of every fish script tracked in the repository.

set -l failed 0
for file in (git ls-files '*.fish')
    if not fish --no-execute $file
        echo "fish syntax error: $file" >&2
        set failed 1
    end
end
exit $failed
