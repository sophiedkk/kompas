#!/usr/bin/env fish
# Checks that every JSON file tracked in the repository parses.

set -l failed 0
for file in (git ls-files '*.json')
    if not jq empty $file 2>/dev/null
        echo "invalid JSON: $file" >&2
        set failed 1
    end
end
exit $failed
