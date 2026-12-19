# TypeScript

The compiler and the linter hold most of this; `make check` runs them and CI
requires them (#1).

- **Strict settings stay on.** `tsconfig.json` keeps `strict`,
  `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and the other
  flags #1 sets. A flag is only ever added.
- **No `any`.** Use `unknown` and narrow it. Values from GJS that arrive
  untyped are narrowed at the boundary where they enter, once.
- **No `@ts-ignore` or `@ts-nocheck`.** A real gap in the `@girs` types gets
  `@ts-expect-error <why>` and a `TODO(#N)` for a fix upstream or in a local
  declaration file.
- **Type assertions (`as`) are rare** and carry a comment that says why the
  type is known. Prefer a type guard.
- **Every promise is handled:** awaited, returned or passed to a handler
  that logs the error. `no-floating-promises` is an error.
- **Exhaustive `switch`** over unions, so a new result kind breaks the build
  where it is not handled.
- **An `eslint-disable` comment names the rule and the reason**, on the one
  line it covers.
- **Formatting is Biome's.** Don't hand-format; run the formatter.
- **No dead code.** knip fails the build on unused files, exports and
  dependencies.
- **Size limits hold in `src`:** complexity 12, nesting depth 3, 4
  parameters, 60 lines per function and 400 lines per file (blank lines and
  comments not counted). An exception is an `eslint-disable-next-line`
  (a file-level `eslint-disable max-lines` for file size) with a reason,
  and a `TODO(#N)` where an issue removes it.
- Pure logic (matching, ranking, history) lives in modules with no GNOME
  imports, so Vitest can test it without a shell. ESLint refuses `gi://`
  and `resource://` imports in `src/lib/`.
