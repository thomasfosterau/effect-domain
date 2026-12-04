# @thomasfosterau/effect-domain-sql

The `@thomasfosterau/effect-domain` ports over Effect's own SQL client (`effect/sql`): an all-or-nothing `Transaction` over `SqlClient.withTransaction`, aggregate repositories on tables the application defines, and an outbox table. Any Effect SQL driver provides the client: `@effect/sql-pg` on a server, `@effect/sql-sqlite-node` in tests, a SQLite build for the browser.

> [!CAUTION]
> Experimental, pre-1.0 and not yet published. It builds on `effect/sql`, which Effect marks unstable.

## Modules

| Import | What it is |
| --- | --- |
| `./Transaction` | `layer`: `Transaction` over the `SqlClient` in context, one transaction per `atomically` and a SAVEPOINT for a nested one. `fromSqlError` maps a driver failure to `TransientFailure` (retryable) or a defect. |
| `./TableRepository` | `layer(aggregate, { table, columns })`: the aggregate's repository on one table, a row per instance with a `version` column as the concurrency token. A taken id, a moved version or a concurrent writer is `VersionConflict`; a named constraint violation is `ConstraintViolated`, which the aggregate maps to its own rejection. Without `columns`, the state is stored as JSON in one `state` column. A save invalidates `keys(aggregate, id)` on the `Reactivity` in context, deferred to the commit, so `sql.reactive` reads refresh. |
| `./Outbox` | `layer()`: `Outbox` on the `effect_domain_outbox` table, a row per event. `createTable()` creates it for a migration. |
| `./QueueOutbox` | `layer()`: `Outbox` as a durable work queue on `effect/persistence`'s `PersistedQueue`. With `PersistedQueue.layerStoreSql` on the same client, an entry is enqueued in the command's transaction, so only what commits reaches a worker; `queue()` is the queue a worker `take`s from, at least once, with retries. |
| `./Idempotency` | `make({ storeId, success })`: `once(key, work)` stores a command's result under the request's idempotency key through `effect/persistence`'s `Persistence`, and replays it for a retry with the same key. With `Persistence.layerSql` on the same client, the result commits or rolls back with the command. |

## Usage

```ts skip-type-checking
import * as PgClient from "@effect/sql-pg/PgClient";
import { Aggregate, Transaction as Domain } from "@thomasfosterau/effect-domain";
import { Outbox, TableRepository, Transaction } from "@thomasfosterau/effect-domain-sql";

// CREATE TABLE lists (id TEXT PRIMARY KEY, version BIGINT NOT NULL, title TEXT NOT NULL,
//   CONSTRAINT lists_title_unique UNIQUE (title))
const DomainLive = Layer.mergeAll(
  Transaction.layer,
  Outbox.layer(),
  TableRepository.layer(SharedList, {
    table: "lists",
    columns: Schema.Struct({ title: Schema.String }),
  }),
).pipe(Layer.provide(PgClient.layer({ url })));

const program = Domain.atomically(Aggregate.execute(SharedList, "l-1", new Rename({ title })));
```

## What it relies on

- The statements use `INSERT … ON CONFLICT … DO NOTHING` and `RETURNING`, which PostgreSQL and SQLite 3.35+ run.
- A constraint is named as the driver reports it: PostgreSQL's constraint name, and on SQLite `table.column` for a unique constraint and the name of a `CHECK`. A violation the driver doesn't name (NOT NULL, a SQLite foreign key) is a defect.
- An event schema must encode to a JSON value; the outbox stores payloads as JSON.

See the [model and port contracts](../../docs/README.md) and this package's [AGENTS.md](AGENTS.md) for its invariants.
