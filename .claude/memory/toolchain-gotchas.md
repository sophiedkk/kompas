---
name: toolchain-gotchas
description: Toolchain traps found in v0.1.0: the TypeScript pin, Biome and Markdown, @girs overloads, podman volume labels
metadata:
  type: reference
---

- **TypeScript is pinned below what npm calls latest.** typescript-eslint
  declares a peer range (8.76: `typescript >=4.8.4 <6.1.0`), and the
  type-aware lint is worth more than the newest compiler.
  `.github/dependabot.yml` ignores the versions outside the range (#29);
  raise both together.
- **Biome skips Markdown** (`!**/*.md` in `biome.json`). Its Markdown
  formatter flattened the YAML frontmatter of the files in this folder.
- **`@girs` can declare a function twice.** `@girs/gnome-shell` 51.0.1 has
  an `any` overload of `Main.pushModal` before the typed one, and a call
  resolves to the first. `ReturnType<typeof f>` reads the last overload, so
  a type test must check what a call returns
  (`tests/shell-types.typecheck.ts`, #23).
- **Podman volume labels:** mounting the shared `node_modules` volume with
  `:Z` from a one-off `podman run` relabels it privately, and the
  Makefile's mounts then fail with EACCES. Use `:z` for one-off mounts of a
  shared volume. The Makefile mounts the working tree with `:z` too, since a
  worktree under `.claude/worktrees/` sits inside it. A worktree also needs
  every tool to skip `.claude/worktrees/` (Biome `!!`, ESLint `ignores`,
  Vitest `--dir tests`), or Biome stops on the nested `biome.json`. Parallel workers each pass their own `VOLUME=...` to make,
  so their `npm ci` runs don't collide.
