#!/usr/bin/env fish
# Self-test of the Claude Code hooks: feeds each one sample tool calls and
# checks that it blocks (exit 2) or allows (exit 0) as expected.

set -l root (git rev-parse --show-toplevel)
set -g hooks $root/.claude/hooks
set -l tmp (mktemp -d)
printf 'Body\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n' >$tmp/bad.md
printf 'Body\n\nCloses #3\n' >$tmp/good.md
set -l failed 0

function check -a hook expect cmd
    jq -n --arg c "$cmd" '{tool_name: "Bash", tool_input: {command: $c}}' | fish $hooks/$hook >/dev/null 2>&1
    set -l got $status
    if test $got -ne $expect
        echo "FAIL $hook: expected exit $expect, got $got: $cmd" >&2
        return 1
    end
end

set -l A no_attribution_guard.fish
set -l B block_dangerous.fish
set -l cases \
    "$A|2|git commit -m 'feat: x' -m 'Co-Authored-By: Claude <noreply@anthropic.com>'" \
    "$A|2|gh pr create --title x --body-file $tmp/bad.md" \
    "$A|2|gh issue create -t x -F $tmp/bad.md" \
    "$A|0|gh pr create --title x --body-file $tmp/good.md" \
    "$A|0|git commit -m 'docs: explain the Claude Code setup'" \
    "$A|0|ls -la" \
    "$B|2|git push --force origin feat/x" \
    "$B|2|git push -f" \
    "$B|2|git push origin +feat/x" \
    "$B|2|git push --force-with-lease" \
    "$B|0|git push -u origin feat/x" \
    "$B|2|git add -A" \
    "$B|2|git add ." \
    "$B|0|git add src/a.ts .github/workflows/ci.yml" \
    "$B|2|git commit -am 'fix: y'" \
    "$B|2|git commit -a -m 'fix: y'" \
    "$B|0|git commit -m 'fix: a bug'" \
    "$B|0|git commit --amend --no-edit" \
    "$B|2|gh pr merge 3 --admin --squash" \
    "$B|0|gh pr merge 3 --auto --squash" \
    "$B|2|pkill -f gnome-shell" \
    "$B|0|kill 12345" \
    "$B|2|git worktree remove --force .claude/worktrees/x" \
    "$A|2|git -C /x commit -m 'feat: x' -m 'Co-Authored-By: Claude <noreply@anthropic.com>'" \
    "$A|2|git -c user.name=x commit -m '🤖 x'" \
    "$B|2|git -C /x push --force origin feat/x" \
    "$B|2|git --git-dir=/x/.git push -f" \
    "$B|2|git -C /x add -A" \
    "$B|2|git -C /x -c core.x=y commit -am 'fix: y'" \
    "$B|2|git -C /x worktree remove --force .claude/worktrees/x" \
    "$B|0|git -C /x push -u origin feat/x" \
    "$B|0|git commit -m 'docs: explain the -a flag'" \
    "$B|0|git commit -m \"fix: use -va for verbose\"" \
    "$B|2|git commit -m 'fix: y' -a" \
    "$B|2|git diff --output=src/a.ts" \
    "$B|2|git -C /x log -p --output src/a.ts" \
    "$B|2|git show HEAD --output='src/a.ts'" \
    "$B|0|git diff --output-indicator-new=+ main" \
    "$B|0|git log --oneline; some-tool --output x"

for case in $cases
    set -l parts (string split -m 2 '|' -- $case)
    check $parts[1] $parts[2] $parts[3]; or set failed 1
end

# A gh of our own answers with one issue by the owner and one by somebody else.
mkdir $tmp/bin
echo '{"data": {"repository": {"issues": {"nodes": [
    {"number": 1, "title": "Own title", "author": {"login": "owner"}, "milestone": null,
     "labels": {"nodes": []}, "blockedBy": {"nodes": []}},
    {"number": 2, "title": "Foreign title", "author": {"login": "someone"}, "milestone": null,
     "labels": {"nodes": []}, "blockedBy": {"nodes": []}},
    {"number": 3, "title": "Ghost title", "author": null, "milestone": null,
     "labels": {"nodes": []}, "blockedBy": {"nodes": []}}]}}}}' >$tmp/issues.json
echo '#!/usr/bin/env fish
switch "$argv[1]"
    case auth
        exit 0
    case repo
        echo owner/kompas
    case api
        jq -r "$argv[-1]" '$tmp'/issues.json
end' >$tmp/bin/gh
chmod +x $tmp/bin/gh
set -l shown (PATH="$tmp/bin:$PATH" fish $hooks/session_start.fish | string collect)
string match -q '*#1  Own title*' -- $shown; or begin
    echo "FAIL session_start.fish: the owner's issue is missing" >&2
    set failed 1
end
string match -qr 'Foreign|Ghost' -- $shown; and begin
    echo "FAIL session_start.fish: it shows the title of somebody else's issue" >&2
    set failed 1
end
string match -q '*2 more by other people*' -- $shown; or begin
    echo "FAIL session_start.fish: it does not count the other issues" >&2
    set failed 1
end

rm -r $tmp
test $failed -eq 0; and echo "hooks: "(count $cases)" cases pass"
exit $failed
