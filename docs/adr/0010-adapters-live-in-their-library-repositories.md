# Adapters live in their library's repository

Each adapter is a package in the repository of the library it adapts, beside that library's own packages: the drizzle-pg adapter in effect-drizzle-ext, the JSON:API adapter in effect-jsonapi, the legation adapter in legation, the RDF adapter in effect-rdf. Each library's own packages still never depend on effect-domain; only the adapter package does, as an optional addition like legation's `-jsonapi` and `-auth` packages. The kernel stays in this repository with its in-memory backend, and depends only on `effect` and effect-ext's `Query`.

We considered keeping every adapter here, as the earlier adapter plans did; that keeps the kernel and its adapters releasing together, but leaves each library's maintainers blind to how the domain uses it.

## Consequences

`effect-domain-drizzle-pg` moves to effect-drizzle-ext. The adapter plans for JSON:API and legation, and the rules in this repository's and legation's agent guides that legation never depends on effect-domain, are restated: the library's core never does, its adapter package does. A kernel change that breaks the adapters needs a release here before the adapter PRs in four repositories, so the kernel's adapter-facing ports deserve the most stability.
