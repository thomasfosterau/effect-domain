# packages/effect-domain-sql — `@thomasfosterau/effect-domain-sql`

The kernel's ports over Effect's own `SqlClient` (`effect/sql`), for any Effect SQL driver. Invariant IDs are defined in [docs/SECURITY.md](../../docs/SECURITY.md#invariant-ids).

## Boundary

- May import the kernel (`@thomasfosterau/effect-domain`, a peer) and `effect`, including its unstable `effect/sql`, `effect/persistence` and `effect/reactivity`. Never a driver package (`@effect/sql-pg`, `@effect/sql-sqlite-*`): those are the application's, and the tests' dev dependencies. No application vocabulary: aggregates and tables are the application's (the test fixtures are the only exception).
- Driver-specific SQL goes through `sql.onDialectOrElse`; a statement every supported dialect runs needs none.

## Invariants

- **`Transaction.layer` never joins an ambient transaction** (`TX-001`): every `atomically` is a `withTransaction`, so a nested one is a SAVEPOINT.
- **Every repository and outbox operation runs on the open transaction** (`TX-002`) and requires `InTransaction`; without a `SqlClient` transaction it dies with `NoOpenTransaction`. Never open a transaction from a port.
- **`save` checks against the version it was given** (`AGG-001`): create inserts with `ON CONFLICT (id) DO NOTHING`, update guards on `version = expected`; a write that returns no row is `VersionConflict`. Never add a read between them.
- **A named constraint violation on a write is `ConstraintViolated`** (`AGG-003`); an unnamed one goes through `fromSqlError`.
- **The queue outbox and idempotency write in the open transaction** (`AGG-002`, `TX-001`): `QueueOutbox.record` and `Idempotency.once` check for one with `openClient`, and their guarantees hold only with the SQL store on the same client. Never offer or store from outside the transaction.
- **A save invalidates only through the transaction's `Reactivity`**, which the client defers to the commit; never invalidate another way.
- **Driver failures go through `fromSqlError`**: retryable is `TransientFailure`, anything else a defect.

## Tests

- `tests/suite.ts` is the contract suite, run on node:sqlite in memory by `tests/sqlite.test.ts` and on PostgreSQL by `tests/integration/postgres.test.ts` (`vp run test:integration`), which also races two writers on separate connections. `tests/integration/global-setup.ts` creates a fresh database on the `PG*` server, or uses `DATABASE_URL_TEST`.
