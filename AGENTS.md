# AGENTS.md

Read [README.md](README.md) and [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) first; they apply to agents too. This file holds only what is agent-specific. Each package's `AGENTS.md` states its boundary and invariants: read it before changing that package.

## Process

- You may open PRs in this repository and keep the body current. Never merge, version or publish.
- Out-of-scope work you spot: file an issue here and move on.
- Use the GitHub MCP tools or `gh` (with `-R thomasfosterau/effect-domain` when the cwd may be another checkout). Write only to this repository.
- The issue is the spec; re-verify its claims against current `trunk` before editing.

## Pitfalls

- Use Effect idioms and Effect's own modules over hand-rolled code; the exceptions are in docs/CONTRIBUTING.md.
- **The kernel is backend-free.** It imports only `effect` and effect-ext's `Query`, `Langtag` and `Edtf` (ADR-0010, ADR-0012, ADR-0014): no `node:*`, driver, Drizzle, effect-jsonapi or legation. The rule `effect-domain/kernel-stays-backend-free` in `fallow-rules.json` enforces it. Only `DomainErrors.ts`, `DomainOntology.ts`, `DomainPlatform.ts`, `DomainTrait.ts` and `internal/platform/**` also import `@alchemy.run/domain` (ADR-0016), which `effect-domain/alchemy-stays-in-the-platform` enforces. Anything else goes in an adapter package.
- **Adapters live in their library's repository** (ADR-0010): the `-jsonapi` adapter in effect-jsonapi, `-legation` in legation, the RDF adapter in effect-rdf, and the PostgreSQL ports in effect-drizzle-ext (`effect-drizzle-ext-domain`). Only that adapter package depends on the kernel; never propose a change to a library's own packages that imports it.
- **JSON:API is a transfer layer.** Resources stay hand-written `Resource.make` definitions in the application; an adapter maps them to commands and state, never derives the domain from them.
- An invariant ID in a comment (`TX-001`) is defined in [docs/SECURITY.md](docs/SECURITY.md#invariant-ids); grep for it to find every site that honours it, and add a row when you cite a new one.
- `vp run -r docgen` executes every `@example`; a missing `@since` fails it.
- `vp run -r test:integration` (part of `vp run ci`) needs PostgreSQL: the `PG*` variables or `DATABASE_URL_TEST`. The dev container provides it (a `postgres` service, with `PG*` set); elsewhere, if none is reachable, say so in the PR body.
- There is no root `CLAUDE.md`; `.claude/CLAUDE.md` imports this file.

## Git hooks

- **`VP_GIT_HOOKS=0` is the recommended way to skip Git hooks.** Use it only when a hook fails for a reason unrelated to the changes being made or committed, such as a sandbox or tooling failure. If a hook fails because of those changes, fix the changes and rerun the hook instead of skipping it.

## Tests

Follow the shared [testing policy](https://github.com/thomasfosterau/create/blob/trunk/docs/testing.md): lints and type checks first; unit tests only for what they can't check, and never trivial; integration tests with mocked collaborators before end-to-end tests. Say in the PR which level a new test belongs to.

## Pull requests

- **Write the PR body with the `pr` skill** from Matt Pocock's skills (`mattpocock-skills:pr`), filling in the repository's pull request template where there is one.
- **Size PRs by judgment, not rules.** Fewer PRs are better: each one costs a CI run and can conflict with others, so don't slice a change into many small PRs. But don't hold back work that's ready to merge while a small remaining piece is finished: open it, and follow up. Keep each PR reviewable. An issue or a thread can take one PR or several, and one PR can cover several issues; do what makes sense.
- **Resolve merge conflicts before you hand a PR over.** Rebase onto `origin/trunk` and push; a PR that conflicts with `trunk` isn't finished.
- **Mark the PR ready for review before CI runs.** As soon as the initial implementation is pushed, undraft the PR — do not wait for CI to finish, for reviews, or for the owner to do it.
- **Watch the PR through to merge.** Monitor CI runs and review activity without being prompted. Fix CI failures, resolve merge conflicts, and address review findings yourself. The task is not done until the PR is merged or explicitly closed; do not stop at "opened a draft and waited."
- **Identify yourself as an agent.** End every PR body and issue you open with a footer line: `— Opened by <agent name> (AI agent)`.

## Fallow

The `fallow` agent skill is linked into `.claude/skills/` and `.agents/skills/` from the installed `fallow` package after `vp install`. The pre-commit hook runs `vp run fallow:audit` and blocks on findings your change introduces; fix them rather than skipping the hook.
