# packages/effect-domain-drizzle-pg — `@thomasfosterau/effect-domain-drizzle-pg`

The kernel's ports on PostgreSQL over effect-drizzle-ext. Invariant IDs are defined in [docs/SECURITY.md](../../docs/SECURITY.md#invariant-ids).

## Boundary

- May import the kernel (`@thomasfosterau/effect-domain`, a peer), `effect`, `drizzle-orm`, `@effect/sql-pg` and effect-drizzle-ext's public entries. No application vocabulary: aggregates, trees and tables are the application's (the test fixtures are the only exception).
- effect-drizzle-ext-pg owns the outbox table and its drain; this package only maps an outbox entry to rows. Generic persistence plumbing goes upstream there, not here.

## Invariants

- **`Transaction.layer` never joins an ambient transaction** (`TX-001`): every `atomically` is a `transact`, so a nested one is a SAVEPOINT.
- **Every repository and outbox operation runs on the open `CurrentTransaction`** (`TX-002`) and requires `InTransaction`; without one it dies with `NoOpenTransaction`. Never open a transaction or reach for the `Database` client from a port.
- **`save` checks against the head it was given** (`AGG-001`): create without an expected version, update with `expectedVersion`. Every chain conflict (`NodeAlreadyExists`, `NodeNotFound`, `StaleVersion`, `VersionConflict`) becomes the kernel's `VersionConflict`.
- **A named constraint violation on a write is `ConstraintViolated`** (`AGG-003`): a classified unique, foreign key, check or exclusion violation that names its constraint. A NOT NULL or unnamed one goes through `fromDriverError`.
- **Driver failures go through `fromDriverError`**: retryable is `TransientFailure`, anything else a defect.

## Tests

- `tests/ports.test.ts` checks the mappings against fakes of `transact` and a leaf chain.
- `tests/integration/` runs against PostgreSQL (`vp run test:integration`): `global-setup.ts` provisions a fresh database from `tests/fixtures/migrations`. Regenerate the migrations with `vp exec drizzle-kit generate --config tests/fixtures/drizzle.config.ts --name <slug>` from this package; never hand-edit them.
