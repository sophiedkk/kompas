---
name: owner-work-style
description: How the owner wants Kompas work done: design decisions together, issue first, one PR at a time with auto-merge
metadata:
  type: feedback
---

- Plan design decisions together: ask, and give a recommended option. Don't
  build while the design is open.
- Every change starts as an issue with acceptance criteria, then one pull
  request that closes it.
- One pull request at a time. Auto-merge is armed as soon as it opens
  (`gh pr merge <n> --auto --squash`); the required `conclusion` check
  decides when it lands.
- Subagents can work in parallel on separate files; the orchestrator
  reviews their diffs before anything is committed.
- Don't report problems to GNOME or propose reports (owner, 2027-01-02): its
  projects don't welcome AI-written reports. Record the cause on our own issue
  and work around it here.

**Why:** the owner set this workflow while starting Kompas and its
predecessor, the maintained Search Light fork.
**How to apply:** ask before anything hard to undo (deleting files or
branches, changing repository settings), and say what was verified and what
was not.
