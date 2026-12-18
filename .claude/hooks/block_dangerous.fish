#!/usr/bin/env fish
# PreToolUse hook (Bash): blocks git and process commands that broke shared
# work before (.claude/rules/worker-discipline.md). Exit 2 blocks the call.

set -l command (jq -r '.tool_input.command // empty' | string collect)
test -n "$command"; or exit 0

function refuse -a reason
    echo "Blocked: $reason (.claude/rules/worker-discipline.md)." >&2
    exit 2
end

string match -qr '\bgit\s+push\b[^;&|]*\s(--force|--force-with-lease|-f|--mirror|\+[^\s]+)(\s|=|$)' -- $command
and refuse "force pushes and +refspecs rewrite shared history; merge origin/main and push plainly"
string match -qr '\bgit\s+add\s+(-A|--all|\.)(\s|$)' -- $command
and refuse "stage explicit paths, another session may share the tree"
string match -qr '\bgit\s+commit\b[^;&|]*\s(--all|-[a-zA-Z]*a[a-zA-Z]*)(\s|$)' -- $command
and refuse "git commit -a stages every change; stage explicit paths"
string match -qr '\bgh\s+pr\s+merge\b[^;&|]*--admin' -- $command
and refuse "never merge past the ruleset with --admin"
string match -qr '\bgit\s+worktree\s+remove\b[^;&|]*--force' -- $command
and refuse "remove a worktree without --force, after its changes are merged"
string match -qr '(^|[;&|]\s*)(pkill|killall)\b' -- $command
and refuse "stop only processes you started, by PID"
exit 0
