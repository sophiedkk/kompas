# Worker discipline

Every agent working in Kompas follows these rules, the orchestrator and each
subagent. Where a hook can hold a rule, it does, and the rule names it.

## Setup

- Read `CLAUDE.md`, the rules under `.claude/rules/` and
  `.claude/memory/MEMORY.md` before the first change.
- A subagent spawns no subagents of its own and does not commit unless its
  brief says so.

## Where things go

- **Worktrees:** `.claude/worktrees/<slug>`, made with `git worktree add`
  from the repository root. Remove one with plain `git worktree remove`
  once its pull request merged.
- **Scratch files:** a subfolder of the session scratchpad named after the
  worker, never the scratchpad root and never the repository.

## Git

- **Stage explicit paths.** `block_dangerous.fish` refuses `git add -A`,
  `git add --all`, `git add .` and `git commit -a`, because another session
  may share the tree.
- **Never force-push and never rebase a pushed branch.** The hook refuses
  `--force`, `-f`, `--force-with-lease` and `git push --mirror`.
- **Never squash locally.** GitHub squashes on merge.
- Check `git branch --show-current` right before committing, and use
  `git -C <absolute path>` instead of `cd` inside a compound command.

## Processes

- Run a long command (a build, the headless shell test) in the background
  and wait for its completion notice. A wait loop has a time limit and polls
  at most once a minute.
- Stop only the processes you started, by PID. Never `pkill -f` or
  `killall`.
- Containers: Node and npm run only in the project's Podman container.

## Reporting

- Report command results you saw. Never claim a green run you did not see.
- Anything wrong outside your task goes in your final report under
  "Findings outside scope", with file, line and one sentence of evidence.
  You don't fix it and you don't file it; the orchestrator files it.
