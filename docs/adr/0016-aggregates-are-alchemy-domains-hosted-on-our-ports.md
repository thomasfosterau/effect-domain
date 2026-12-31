# Aggregates are Alchemy Domain's, hosted on our ports

effect-domain should let a developer write what they would write for [Alchemy Domain](https://alchemy.run/domain), plus an ontology, reads, field roles and the rest of the kernel, and commit it in one ACID transaction on the application's own database. Its own `Aggregate.make` resembles Alchemy's but is a different API, so every Alchemy concept has to be designed again here, and no Alchemy code runs unchanged.

Aggregates, commands, events, rejections, decisions, views and policies are therefore declared with `@alchemy.run/domain` itself. effect-domain supplies two things around them:

- **A platform.** Alchemy hosts a model through a public port, `Platform`: its kits decide, fold and route, and the platform stores the results and chooses when deliveries run. Ours stores through the existing `Transaction`, `Repository` and `Outbox` ports and delivers to views and policies inside the open transaction. The same model runs on Alchemy's other platforms, where those deliveries are eventual.
- **The ontology as an aggregate's state.** A root type's extent is the state of a `Domain.Aggregate`, and a view of that aggregate in the kernel's own terms is what the adapters take.

The database stays the source of truth: an instance is loaded from the application's tables, and events are never replayed to rebuild it.

This amends [ADR-0010](0010-adapters-live-in-their-library-repositories.md): the kernel also depends on `@alchemy.run/domain` and on `alchemy`, which it imports. Only the modules that declare or host aggregates import them. `Type`, `Ontology`, `Read`, `FieldRole`, `Relationship` and the other modules that describe a domain don't, so an adapter that only reads types never loads Alchemy.

## Considered Options

- **Reimplement Alchemy's API here.** The kernel would stay small, but the copy would trail each Alchemy release, and its stories, explorer and prover, which run Alchemy's own classes, would not apply.
- **Stay similar, and convert.** `effect-domain-alchemy` does this today. A converted aggregate runs on Alchemy, but code written for Alchemy doesn't run here, and the prover can't read a converted handler.
- **Wait for a stable release.** Alchemy Domain is a beta. Waiting avoids churn, but the kernel would keep growing its own versions of the same concepts, each one more to migrate.

## Consequences

- We follow a beta. The peer range names one exact version, each upgrade is its own pull request that runs the contract suite, and `Platform` and its kits are the only host-side API we use. Alchemy Domain is Apache-2.0, so a fork is possible if it is abandoned.
- Installing the kernel also installs `alchemy` and the prover's solver, `z3-solver` (12 MB and 38 MB on disk). Neither the solver nor its parser loads unless the prover runs.
- A command carries its instance's id, and a handler returns events that `evolve` folds, where today it returns the next state. Every declared aggregate changes.
- Alchemy counts an instance's events and `Repository` counts its accepted changes. Both numbers are kept: the repository's still guards the save (`AGG-001`).
- Alchemy's clients have no typed error for a lost race or a failed database. The platform holds a lock on the instance where the database has one and retries a conflict when it opened the transaction; what is left is a defect that one exported function turns back into `VersionConflict` or `TransientFailure`.
- Several sends inside one `Transaction.atomically` commit together only on our platform. Code meant for every platform uses `Domain.Decision`.
- A policy that calls an external system can't run inside the transaction, so a policy can be marked to run after the commit.
- The kernel's `Aggregate.make`, `Decision` and `Policy`, and the `effect-domain-alchemy` package, are retired once nothing uses them. The [migration plan](../alchemy-migration.md) has the order.
