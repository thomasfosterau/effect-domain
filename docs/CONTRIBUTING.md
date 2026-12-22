# Contributing

A pnpm workspace: the kernel (`packages/effect-domain`), its adapter packages as they land (private until published), `examples/website`, which runs the kernel under the adapters published from their libraries' repositories, and `tests/dist-consumer`, which type-checks a consumer fixture against every package's emitted declarations. Each package's `AGENTS.md` states its boundary and invariants.

## Workflow

- Branch off `trunk` and open a pull request into `trunk`; squash-merge with a conventional prefix (`feat:`, `fix:`, `docs:`, `chore:`). Never commit to `trunk` directly.
- Open a draft PR as soon as you start, so others can see the work.
- Rebase onto `origin/trunk` rather than merging it in.
- Found something out of scope? File an issue and move on. Keep issue bodies evergreen: edit the body with context, findings and the chosen fix rather than appending comments.
- Dependabot updates dependencies. Update one by hand only when your change needs it, or for the steps Dependabot can't do ([below](#dependencies)).

## Toolchain

[Vite+](https://viteplus.dev) (`vp`) manages Node, pnpm and the tools; use it rather than `npx` or bare `pnpm`. `vp install` installs dependencies and the git hooks (pre-commit runs `vp staged`, then `vp run fallow:audit`), and its `prepare` step patches the native `tsc`, oxlint and tsrs (Vite+'s type-aware lint backend) with `@effect/tsgo`.

| Command | What it does |
| --- | --- |
| `vp check` | Format and lint (type-aware). `--fix` applies fixes. |
| `vp run check` | The type gate: every package's `tsc` (including `tests/**/*.types.ts`) and the dist-consumer check against built `dist/`. A new package's `check` must be added to the root task in `vite.config.ts`. |
| `vp run -r test:unit` | Every package's unit tests. `vp test run tests/x.test.ts` from inside a package runs one file. |
| `vp run -r test:coverage` | The suites under each package's coverage thresholds (`vite.package.ts`); never lower one to pass. |
| `vp run -r build` | Every package's `dist/`. |
| `vp run -r docgen` | Type-checks and runs every JSDoc `@example`; output under each package's gitignored `docs/`. |
| `vp run fallow:audit` | Fallow's change-set audit, after `test:coverage` writes the map it reads. |
| `vp run -r test:integration` | The PostgreSQL suites (the kernel's SQL backend's and the example's): set the `PG*` variables for a local server, which gets a fresh database per run, or `DATABASE_URL_TEST`. |
| `vp run ci` | Everything CI runs, in order, stopping at the first failure (needs the PostgreSQL above; the dev container provides one). |
| `vp run release:dry-run` | Builds and lists what the Release workflow would publish, without publishing. |

[Fallow](https://docs.fallow.tools) checks dead code, duplication, complexity and the package boundaries (`.fallowrc.json`, `fallow-rules.json`). `vp run fallow:audit` (which runs `test:coverage` first, for the CRAP scores) audits your change against `origin/trunk`; the pre-commit hook runs it and blocks on a failing verdict. Its findings are guidance, not dogma, and CI doesn't run it.

## Coding guidelines

- **Effect.** Use Effect v4 idioms throughout. Strongly prefer Effect's own modules (`Array`, `Option`, `Schema`, `Match`, `Clock`, …) over hand-rolled equivalents, and convert existing code where practical. Exceptions: non-Effect third-party APIs (adapt them at the edge) and measured hot paths. Read the installed `effect` (`node_modules/effect/dist/*.d.ts`, its `AGENTS.md` and `ai-docs/`) rather than guessing at an API. Tagged errors are `Schema.TaggedError<Self, { readonly brand: unique symbol }>()(tag, fields)`; commands and events are `Schema.TaggedClass`es.
- **Absence.** A field or return that may be absent is `Option.Option<T>`, never `T | null`. An options-bag member is `readonly x?: T`; an optional parameter is `x?: T`; neither takes `| undefined`. Keep `x?: Option.Option<T>` only where `none` is itself a value callers forward. Wire contracts (JSON:API documents, legation's protocol) keep their native forms.
- **Imports.** Effect modules as namespaces under their own names (`Array`, `Record`, …; reach the native globals through `globalThis`). Relative imports carry `.ts` (the build rewrites them to `.js`).
- **Exports.** Effect v4's layout: one PascalCase module per file, re-exported as a namespace from `index.ts` (`export * as Aggregate from "./Aggregate.ts"`) and importable on its own subpath (`./Aggregate`). A new module needs its `exports` and `publishConfig.exports` entries. `./Testing` stays off the barrel.
- **Backend-free kernel, adapters at the edge.** The kernel names ports (`Transaction`, `Repository`, `Outbox`) and never a driver; each adapter package fills them for one library (effect-drizzle-ext, effect-jsonapi, legation). No application vocabulary: aggregates, tables and resources are the application's.
- **Lints.** Fix findings in code. A rule is relaxed only in `vite.config.ts`, scoped to the files it can't apply to, with the reason.
- **Comments.** A file comment only for non-obvious context, under 50 words. TSDoc where it helps a consumer in their editor: what an export is for, its error channel and the invariant IDs it honours ([SECURITY.md](SECURITY.md#invariant-ids)); don't restate the signature. Every export and module header carries `@since <version>`, and every `@example` is a complete program that docgen runs (import the package by name, no `declare const`, must not throw). Inline comments only for what the code can't say. Never cite issues, PRs or CI runs; stable external documentation links are fine.
- **Tests** follow the shared [testing policy](https://github.com/thomasfosterau/create/blob/trunk/docs/testing.md), and live in each package's `tests/`, mirroring the module they cover. Import `describe` / `expect` from `vite-plus/test` and take `it` from `@effect/vitest` (`it.effect`); never `Effect.runPromise` in a test body. `tests/*.types.ts` hold compile-time assertions (`expectTypeOf`, `@ts-expect-error`). Test logic that can break; don't test what the type system or a lint already checks.

## Before pushing

Run `vp run ci` (CI runs exactly that on Node 26.15.1, and `vp run ci:node`, the suites and builds, on Node 24.24.0, with a PostgreSQL service), then the fallow audit (the pre-commit hook does). If a gate can't run where you are, say which and why in the PR body. `uvx zizmor --offline .github` audits the workflows; each action is pinned to a full commit SHA with its version in a comment (`uses: actions/checkout@<sha> # v7.0.1`), and Dependabot updates both. Node versions are exact pins; update `.node-version` and the workflow matrix together deliberately.

## Dependencies

Dependabot ([dependabot.yml](../.github/dependabot.yml)) opens `@thomasfosterau/*` updates daily and every other update weekly, on Wednesday morning Melbourne time: the named runtime sets (`effect` and the like) each in one PR, and every other development dependency in the single `toolchain` group. Security updates skip the schedule and open as soon as an advisory lands, one PR each. Vite+ selects Node.js from `.node-version` and pnpm from `packageManager`; pnpm's own switching is off (`runtimeOnFail` / `pmOnFail`), so one version of each is installed and used. `packageManager` also pins pnpm with the SHA-512 of its `pnpm` npm tarball, and Vite+ fails on a mismatch. From pnpm 12 the executable is in the `@pnpm/exe.*` platform package, which the pin does not cover: Vite+ checks that against the registry's `dist.integrity`. After changing the version, print the new pin with `vp pm view pnpm@<v> dist.integrity | cut -d- -f2 | base64 -d | od -An -v -tx1 | tr -d ' \n'` and write it as `pnpm@<v>+sha512.<hex>`.

Every external version lives in the `pnpm-workspace.yaml` catalog (`catalogMode: strict`); after editing it, run `vp install` and commit `pnpm-lock.yaml`. Dependabot groups the sets that must move together. By hand, on the matching PR:

- The `vite` override in `pnpm-workspace.yaml` and the dev container's workspace image tag in `.devcontainer/compose.yaml` (both equal to `vite-plus`), and the npm aliases `typescript` and `@typescript/native`.
- An `@effect/tsgo` whose `components` table covers the new oxlint, tsrs and `@typescript/native`; `@vitest/coverage-istanbul` equal to vite-plus's `vitest`.
- `@effect/vitest` moves with `effect`.
- `catalogs.peers`. The published `effect` peer is `^4.0.0` unless a dependency needs more; name the reason in the catalog comment.

## Changesets

Every change to a published package's behaviour, or to a doc comment that reaches its `.d.ts`, needs a changeset (`vp exec changeset`) naming each package it changes. Docs-, CI- and tooling-only changes need none, and private packages take none. Never version or publish by hand: the Release workflow opens the `chore: version packages` PR, then isolates build/pack, npm OIDC publishing, and tagging in separate jobs. `vp run release:dry-run` shows what a local release would publish; see [PUBLISHING.md](PUBLISHING.md).

All packages version together: `.changeset/config.json` puts every `@thomasfosterau/*` package in one `fixed` group, so each release gives them all the same version. A package marked `private` is left out until it is made public, then joins at the group's version.
