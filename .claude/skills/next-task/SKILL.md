---
name: next-task
description: Reads the open issues, picks the issue the user names or the oldest unblocked issue of the active milestone, and turns it into a work plan that names the sources, files, rules and acceptance criteria. Use when the user asks what to work on next.
allowed-tools: Read, Grep, Glob, Bash
argument-hint: "[issue number] (optional)"
---

# /next-task

Turns an open issue into a plan. It is the orient and read-the-contract step
of `.claude/rules/issue-workflow.md`. It plans the work; it does not do it.

## Steps

1. **Read the open issues.** Use the SessionStart hook output, or run
   `gh issue list --state open`. Take the issue the user named. Otherwise
   take the oldest open issue of the active milestone that no open issue
   blocks. Check blockers for each candidate:

   ```sh
   gh api repos/sophiedkk/kompas/issues/<n>/dependencies/blocked_by
   ```

   An issue with an open blocker is not picked. Name the blocker as the real
   next task.

2. **Read the issue.**

   ```sh
   gh issue view <n> --json title,body,comments \
     --jq '.title, .body, (.comments[] | "--- comment ---", .body)'
   ```

   Never use `--comments`: it prints nothing for an issue without comments.

3. **State the plan:**
   - **What:** the task in one or two sentences.
   - **Sources and files:** the GNOME Shell, Mutter or GJS source, the
     documentation and the `docs/architecture.md` sections that govern the
     work, and the repository files it touches. Find the files by searching,
     never by guessing a path.
   - **Rules:** which files under `.claude/rules/` apply. `worker-discipline`
     always does.
   - **Done:** the issue's `## Acceptance criteria` checklist, and the
     command or test that proves each item.

4. **Stop there.** Do not edit the issue, create a branch or commit. You
   record progress after the work is verified.
