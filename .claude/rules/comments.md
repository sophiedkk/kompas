# Comments

- A comment says why. The code shows what. Most code needs no comment.
- No change narration ("previously", "now correctly", "was"): history
  belongs in the commit, the pull request or the issue. When code changes,
  its comment is rewritten whole to describe only the new code.
- Two markers only:
  - `// TODO(#N): <what is missing>` for pending work, always with an issue.
  - `// NOTE: <citation and one sentence>` for a settled decision, at most
    three lines.
- No `FIXME`, `HACK`, `XXX` or `WIP`. Deferred work is a `TODO(#N)`, never
  prose like "handled later".
- A run of plain `//` comments is at most eight lines. Longer text belongs
  in `docs/architecture.md`, the issue or the pull request.
- TSDoc (`/** ... */`) only on exported items whose use is not obvious from
  the name and type.
