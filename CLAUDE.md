# CLAUDE.md

**Kompas** is a keyboard launcher for GNOME Shell 51, written in TypeScript
and compiled to the JavaScript modules GNOME Shell loads. It draws its own
popup, finds apps, open windows and search provider results, and acts on
them. Kompas in prose, `kompas` in identifiers, UUID
`kompas@sophiedkk.github.io`.

## The design is recorded in `docs/architecture.md`

Read it first. It records each decision with its ground, in numbered
sections that code and issues cite, so a section keeps its number. Where no
source governs a decision, it says "no specification governs this: our own
design". It describes the design as it stands; git and the tracker keep the
history.

The one rule every change keeps: **Kompas never touches the overview's
actors.** No reparenting of `Main.overview.searchEntry` or the search
controller, and no overrides of `Main.overview` methods or
`SearchResult.prototype`. Search Light's crashes came from that
(`.claude/memory/search-light-lessons.md`).

## Repo map

- `src/`: the extension. `lib/` holds the code with no GNOME imports,
  `sources/` the result sources and `commands/` the command modules.
- `schemas/`: the GSettings schema.
- `tests/`: Vitest unit tests, and in `tests/shell/` the checks the headless
  shell harness runs.
- `scripts/checks/`: the guards CI runs (fish syntax, JSON, the hook
  and harness log self-tests), each a fish script you can run locally.
- `.github/workflows/ci.yml`: CI. Its `conclusion` job is the one required
  check on `main`; every new job joins its `needs`.
- `.claude/`: rules, memory, hooks, agents and skills for Claude Code.

## Issue workflow

The open issue list is the worklist (`.claude/rules/issue-workflow.md`).
Read an issue with `gh issue view <n> --json title,body,comments`. Every
issue opens with a summary and an `## Acceptance criteria` checklist.
Milestones are releases (`v0.1.0`, ...). A pull request declares
`Closes #N`, one keyword per issue, and auto-merge is armed the moment it
opens (`gh pr merge <n> --auto --squash`). Work found on the way is filed
as an issue and fixed before the next unit starts.

## Hard rules

- **Sources are the oracle:** the GNOME Shell, Mutter and GJS source at the
  pinned version and the official GNOME and freedesktop documentation. Read
  the governing source before implementing and cite it
  (`.claude/rules/spec-adherence.md`).
- **Extension lifecycle:** `disable()` undoes everything `enable()` did,
  and no actor is moved or destroyed from inside an input or focus handler
  (`.claude/rules/gnome-extension.md`).
- **Build in the container:** Node, npm and their packages run only inside
  the project's Podman container, never on the host.
- **TypeScript:** strict compiler settings, type-aware ESLint, Biome, knip
  and Vitest, all run by `make check` (`.claude/rules/typescript.md`).
- **Tests:** never weaken, skip or delete a test to make a build pass
  (`.claude/rules/testing.md`).
- **Comments** follow `.claude/rules/comments.md`; **prose** follows
  `.claude/rules/writing-style.md`.
- **Branches** are `<type>/<kebab-slug>` with a Conventional Commits type.
  `main` changes only through squash-merged pull requests; never force-push.
- **No AI attribution** in a commit, PR, issue, comment or code. A hook
  blocks a commit or PR command that carries one.
- **No personal data** in code, tests, fixtures, issues or commits: invented
  names and values only.
- **Every agent follows `.claude/rules/worker-discipline.md`.**
- **Record progress on the tracker and commit before ending a session.**

## Working discipline (`.claude/`)

- Rules: `issue-workflow`, `typescript`, `gnome-extension`, `testing`,
  `comments`, `writing-style`, `spec-adherence`, `worker-discipline`.
- Agents: `implementer`, `gnome-researcher`. Skill: `/next-task`.
- Hooks: `no_attribution_guard.fish`, `block_dangerous.fish`,
  `session_start.fish`.
- Memory: `.claude/memory/MEMORY.md` is the index. Learnings about this
  project go there, tracked in git, never only in a per-user folder.

## References

- GNOME Shell source: <https://gitlab.gnome.org/GNOME/gnome-shell>
- Mutter source: <https://gitlab.gnome.org/GNOME/mutter>
- GJS API documentation: <https://gjs-docs.gnome.org/>
- GNOME Shell extensions guide: <https://gjs.guide/extensions/>
- The tracker: `gh issue list --state open`
