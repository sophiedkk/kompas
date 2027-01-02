#!/usr/bin/env fish
# SessionStart hook: prints the open issues with milestone and open blockers,
# git status and the last 10 commits, so every session starts oriented.
# Anybody can open an issue here, so a title by anyone but the owner is only counted.
# It always exits 0: a failing hook must never block a session.

cd (git rev-parse --show-toplevel 2>/dev/null; or pwd)

if command -q gh; and gh auth status >/dev/null 2>&1
    set -l nwo (string split / -- (gh repo view --json nameWithOwner --jq .nameWithOwner 2>/dev/null))
    echo "=== open issues (read one with: gh issue view <n> --json title,body,comments) ==="
    gh api graphql -f owner=$nwo[1] -f name=$nwo[2] -f query='
      query($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          issues(first: 100, states: OPEN, orderBy: {field: CREATED_AT, direction: ASC}) {
            nodes { number title author { login } milestone { title } labels(first: 10) { nodes { name } }
                    blockedBy(first: 20) { nodes { number state } } } } } }' \
        --jq '(.data.repository.issues.nodes | map(select(.author.login == "'$nwo[1]'"))) as $own
          | (.data.repository.issues.nodes | length) as $all
          | ($own[]
          | ([.blockedBy.nodes[] | select(.state == "OPEN") | "#\(.number)"]) as $b
          | "#\(.number)  \(.title)  [\([.labels.nodes[].name] | join(", "))]"
            + (if .milestone then "  (\(.milestone.title))" else "" end)
            + (if ($b | length) > 0 then "  BLOCKED-by \($b | join(","))" else "" end)),
            (if $all > ($own | length)
             then "  \($all - ($own | length)) more by other people, titles left out" else empty end)' 2>/dev/null
    or echo "  (could not read the issues)"
else
    echo "=== open issues ==="
    echo "  (gh is missing or not authenticated)"
end

echo
echo "=== git status ==="
git status --short --branch 2>/dev/null | head -40
echo
echo "=== last 10 commits ==="
git log --oneline -10 2>/dev/null
exit 0
