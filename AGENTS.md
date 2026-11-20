# AGENTS.md

Read [README.md](README.md) and [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) first; they apply to agents too. This file holds only what is agent-specific. Each package's `AGENTS.md` states its boundary and invariants: read it before changing that package.

## Process

- You may open PRs in this repository (draft first, ready once the gates pass) and keep the body current. Never merge, version or publish.
- Out-of-scope work you spot: file an issue here and move on.
- Use the GitHub MCP tools or `gh` (with `-R thomasfosterau/effect-domain` when the cwd may be another checkout). Write only to this repository.
- The issue is the spec; re-verify its claims against current `trunk` before editing.

## Pitfalls

- Use Effect idioms and Effect's own modules over hand-rolled code; the exceptions are in docs/CONTRIBUTING.md.
- **The kernel is backend-free.** It imports only `effect`: no `node:*`, driver, Drizzle, effect-jsonapi or legation. The rule `effect-domain/kernel-stays-backend-free` in `fallow-rules.json` enforces it. Anything else goes in an adapter package.
- **legation never depends on this repository.** The `-legation` adapter depends on legation, not the reverse; don't propose a change to legation that imports the kernel.
- **JSON:API is a transfer layer.** Resources stay hand-written `Resource.make` definitions in the application; an adapter maps them to commands and state, never derives the domain from them.
- An invariant ID in a comment (`TX-001`) is defined in [docs/SECURITY.md](docs/SECURITY.md#invariant-ids); grep for it to find every site that honours it, and add a row when you cite a new one.
- `vp run -r docgen` executes every `@example`; a missing `@since` fails it.
- `vp run -r test:integration` (part of `vp run ci`) needs PostgreSQL: the `PG*` variables or `DATABASE_URL_TEST`. If none is reachable, say so in the PR body.
- There is no root `CLAUDE.md`; `.claude/CLAUDE.md` imports this file.

## Fallow

The pre-commit hook runs `vp run fallow:audit` and blocks on findings your change introduces; fix them rather than skipping the hook.
