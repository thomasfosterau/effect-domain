---
"@thomasfosterau/effect-domain": minor
---

Add a SQL backend over Effect's own `SqlClient` (`effect/sql`, unstable), for any Effect SQL driver: `SqlTransaction` (`Transaction` over `withTransaction`, SAVEPOINT nesting), `SqlRepository` (a row per instance with a `version` column, `VersionConflict` and `ConstraintViolated` on a lost race or a named constraint, `Reactivity` invalidation at commit), `SqlOutbox` (an outbox table), `SqlQueueOutbox` (the outbox as a `PersistedQueue` enqueued in the transaction) and `SqlIdempotency` (a command's result stored under its idempotency key in the same transaction and replayed for a retry).
