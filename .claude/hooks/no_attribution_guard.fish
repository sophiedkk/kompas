#!/usr/bin/env fish
# PreToolUse hook (Bash): blocks a commit, push, pull request or issue command
# whose text, or whose --body-file / -F file, carries AI attribution.
# Exit 2 blocks the call and returns stderr to Claude.

set -l command (jq -r '.tool_input.command // empty' | string collect)
string match -qir '\bgit(\s+(-C|-c|--git-dir|--work-tree)(=|\s+)\S+|\s+(--no-pager|-P))*\s+(commit|push)\b|\bgh\s+(pr|issue)\s+(create|edit|comment|merge)\b' -- $command
or exit 0

set -l text $command
for file in (string match -ar -g '(?:--body-file|-F)[=\s]+([^\s;&|]+)' -- $command)
    set file (string trim -c '\'"' -- $file)
    test -f $file; and set -a text (cat $file | string collect)
end

set -l pattern 'co-authored-by:[^\n]*(claude|anthropic)|generated (with|by) \[?claude|claude\.com/claude-code|noreply@anthropic\.com|🤖'
if string match -qir -- $pattern (string join \n -- $text)
    echo "Blocked: this command carries AI attribution (Co-Authored-By, 'Generated with Claude', 🤖). Remove it from the message or body file and retry. Commits, pull requests and issues describe only the change." >&2
    exit 2
end
exit 0
