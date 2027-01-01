# Issue workflow

GitHub Issues is the tracker, and the open issue list is the worklist. Issue
state changes only through `gh`; work is never tracked only in a chat.

## The loop

1. **Orient.** The SessionStart hook prints the open issues with their
   milestone and open blockers. Take the issue the owner names; otherwise the
   oldest open issue of the active milestone that no open issue blocks.
   Read it with:

   ```sh
   gh issue view <n> --json title,body,comments \
     --jq '.title, .body, (.comments[] | "--- comment ---", .body)'
   ```

   Never use `--comments`: it prints nothing for an issue without comments.
2. **Read the contract.** The body opens with a plain summary (what, why,
   decisions, citations), then `## Acceptance criteria` as a checklist.
3. **Do the work** on a branch `<type>/<kebab-slug>`, with the Conventional
   Commits type that fits the change (`feat`, `fix`, `docs`, `ci`, `build`,
   `test`, `refactor`, `perf`, `chore`). Read the governing source first
   (`spec-adherence.md`).
4. **Record progress.** Tick each acceptance criterion once it is verified,
   and post decisions or findings as issue comments. The issue thread is
   the durable record.
5. **Open the pull request** with `Closes #N`, one keyword per issue
   ("Closes #1, #2" closes only #1). Arm auto-merge right away, as its own
   command: `gh pr merge <n> --auto --squash`. The squash commit takes the
   PR title, so the title is a Conventional Commits subject.

One pull request at a time: the next branch starts from `main` after the
previous one merged. Bring a branch up to date with `git merge origin/main`,
never a rebase of a pushed branch.

## Fix first

An issue filed while working a unit is fixed before the next unit starts.
Filing is the record, not permission to move on. A finding small enough to
fix in the same branch is fixed there.

## Milestones are releases

A milestone is a release `vX.Y.Z` with one theme. A release is cut when its
milestone has no open issues. Work found on the way goes in the current
milestone. The next milestone always exists, so work that can't finish now
has a home.

Every milestone has an "Architecture review for vX.Y.Z" issue that blocks
its implementation issues. A reviewer who did not write the sections under
review checks `docs/architecture.md` against the sources for the parts that
milestone builds, and each finding is fixed in the record first. No
specification governs this gate: our own design.

Every milestone also has an "Independent code review for vX.Y.Z" issue, and
the release waits for it. Reviewers who did not write the code read it for
faults, each finding is checked before it counts, and a second round reads
the fixes. No specification governs this gate: our own design.

## Relationships

Use GitHub's own sub-issues and "blocked by" links, never a prose "see
also". A blocked issue is not picked until its blocker closes.

## Labels

`bug`, `enhancement` and `documentation`, plus `ci`, `build` and `test`
where they fit. The milestone carries the release; there is no other
priority scheme until the issue list needs one.
