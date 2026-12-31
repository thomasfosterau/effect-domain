# @thomasfosterau/effect-domain

The domain-driven design kernel: aggregates, commands decided by pure Effects, declared reads, and the `Transaction`, `Repository`, `Outbox` and read ports an adapter fills. It imports only `effect` and effect-ext's `Query` and `Langtag`, so it runs in the browser as well as on the server; `./DomainPlatform`, `./DomainOntology`, `./DomainTrait` and `./DomainErrors` alone also need the optional peer `@alchemy.run/domain`.

> [!CAUTION]
> Experimental and pre-1.0. The API may change in any release.

Its model of commands, events, rejections and pure `decide` functions follows [Alchemy](https://alchemy.run/)'s Domain library; the [workspace README](../../README.md#inspiration) says where it departs.

## Modules

| Import | What it is |
| --- | --- |
| `@thomasfosterau/effect-domain` | Every module below except those that need Alchemy and `Testing`, as a namespace. |
| `./Aggregate` | `make`, `.creates`, `.handles`, `.onConstraint`, `send`, `revert`. |
| `./Type` | `make`, `of`, `refine`, `isSubtypeOf`: the types of an ontology and their instances. |
| `./Ontology` | `make`: a closed set of types, with each type's extent, its instance schema, and its relationships and inverses. |
| `./VersionTree` | `define`: a hierarchy of levels, markers and leaves, whose every change appends a version; checked at module load, with each level's path and the leaves below it; `fromOntology` derives one from an `Ontology`, every type a leaf. The model only: an adapter stores it (effect-orm's `effect-orm-domain`). |
| `./Trait` | `make`, `.handles`: fields, commands and computed fields a library ships for types to include. |
| `./Correspondence` | `equivalent`, `narrower`, `close`, `annotate`: correspondences from types and fields to published ontologies, and `classesOf` and `fields` for encodings. |
| `./FieldRole` | `managed`, `sensitive`, `writeOnce`, `translatable`: field roles every encoding honours, the create and update payloads derived from them, and `create` / `update` / `checkTransition` for handlers. |
| `./Locale` | `patch`, `resolve`, `stale`, `isStale`: translatable fields in a base locale and per-locale facets with lineage (experimental, ADR-0012). |
| `./Read` | `make`, `.where`, `evaluate`, `narrow`, `run`: reads of a type's extent, filtered, sorted and windowed by effect-ext's `Query`, with their in-memory implementation and the `Implementation` port a backend fills. |
| `./Relationship` | `one`, `many`: relationship fields holding target ids; `declarationOf`; `rejectOutOfRange`. |
| `./Tenancy` | `fields`, `CurrentTenant`, `withTenant`: the tenant scope `send`, `load` and `Read.run` enforce. |
| `./Audit` | `fields`, `CurrentActor`, `withActor`: created and updated stamps, set at commit. |
| `./Archive` | `fields`, the `Archive` and `Restore` commands and their handlers and events, and `isActive`, the default read filter. |
| `./Stamp` | `stamped`, `apply`: the stamped fields `send` fills at commit. |
| `./OpenStatement` | The open statements an instance carries beside its declared fields, `merge` and `assertedClasses`. |
| `./Decision` | `accept`, `unchanged`: what a handler returns. |
| `./Transaction` | The `Transaction` port, `atomically` and the `InTransaction` marker; `staged`, `makeJournal` and `stage` for backends without interactive transactions. |
| `./Repository` | The repository port and `Version`. |
| `./History` | The history port of a backend that keeps versions, the `Change` each save carries, `withDetails`, and `reapply` for `Aggregate.revert`. |
| `./Policy` | `on`, `send`, `run`: reactions of the form "when this event is recorded, send that command", run in one transaction (experimental). |
| `./Outbox` | The outbox port and its `Entry`. |
| `./Errors` | `AggregateNotFound`, `AggregateAlreadyExists`, `VersionConflict`, `ConstraintViolated`, `TransientFailure`, `DeclarationError`, `InvalidRefinement`, `RelationshipOutOfRange`. |
| `./Testing` | An in-memory backend for every port, in either transaction mode (`layer`, `layerStaged`), reads over it (`reads`), and the read conformance suite (`readConformance`, `verifyReads`). |
| `./DomainPlatform` | `layer`, `aggregate`, `surfaceFailures`, `expecting`, `revert`: hosts models declared with `@alchemy.run/domain` on the kernel's ports, each command in one transaction with its views and policies ([guide](../../docs/README.md#alchemy-domain-models-experimental); experimental, ADR-0016). |
| `./DomainOntology` | `on`, `aggregate`: an ontology's root type as the state of a `Domain.Aggregate`, with handlers that name the types they accept ([guide](../../docs/README.md#an-ontology-as-an-alchemy-aggregate); experimental). |
| `./DomainTrait` | `make`: a trait whose commands and events are Alchemy Domain's (experimental). |
| `./DomainErrors` | The kernel's rejections as `Domain.Rejection`s, for a command's `rejects` (experimental). |
| `./DomainStore` | The port for what a hosted model keeps beside its state: event counts, events, receipts and view snapshots (experimental). |
| `./SqlDomainStore` | `layer()`: `DomainStore` on four tables over the `SqlClient` in context. `createTables()` creates them for a migration (experimental). |
| `./Errors` | `AggregateNotFound`, `AggregateAlreadyExists`, `VersionConflict`, `ConstraintViolated`, `TransientFailure`, `DeclarationError`, `InvalidRefinement`, `RelationshipOutOfRange`, `CrossTenantAccess`, `IdempotencyConflict`, `InstanceArchived`, `StaleVersion`, `VersionNotFound`, `ModelNotHostable`, `RuleBroken`. |
| `./SqlTransaction` | `layer`: `Transaction` over the `SqlClient` in context, one transaction per `atomically` and a SAVEPOINT for a nested one. `fromSqlError` maps a driver failure to `TransientFailure` (retryable) or a defect. |
| `./SqlRepository` | `layer(aggregate, { table, columns })`: the aggregate's repository on one table, a row per instance with a `version` column as the concurrency token. A taken id, a moved version or a concurrent writer is `VersionConflict`; a named constraint violation is `ConstraintViolated`. Without `columns`, the state is stored as JSON in one `state` column. A save invalidates `keys(aggregate, id)` on the `Reactivity` in context, deferred to the commit. |
| `./SqlOutbox` | `layer()`: `Outbox` on the `effect_domain_outbox` table, a row per event. `createTable()` creates it for a migration. |
| `./SqlQueueOutbox` | `layer()`: `Outbox` as a durable work queue on `effect/persistence`'s `PersistedQueue`, enqueued in the command's transaction; `queue()` is the queue a worker `take`s from, at least once. |
| `./SqlIdempotency` | `make({ storeId, success, request })`: `once(key, request, work)` stores a command's result under its idempotency key, scoped to the current tenant and actor, with a digest of the request, through `effect/persistence`'s `Persistence`, in the same transaction, and replays it for a retry of the same request. |
| `./Testing` | An in-memory backend for every port, in either transaction mode (`layer`, `layerStaged`), reads over it (`reads`), and the read conformance suite (`readConformance`, `verifyReads`). |

The [guide](../../docs/README.md) explains the model and each port's contract.

## SQL backend

The `Sql*` modules fill every port over Effect's own SQL client (`effect/sql`, which Effect marks unstable), so they need nothing beyond `effect`. Any Effect SQL driver provides the `SqlClient`: `@effect/sql-pg` on a server, `@effect/sql-sqlite-node` in tests, a SQLite build in the browser.

```ts skip-type-checking
import * as PgClient from "@effect/sql-pg/PgClient";
import {
  Aggregate,
  SqlOutbox,
  SqlRepository,
  SqlTransaction,
  Transaction,
} from "@thomasfosterau/effect-domain";

// CREATE TABLE lists (id TEXT PRIMARY KEY, version BIGINT NOT NULL, title TEXT NOT NULL,
//   CONSTRAINT lists_title_unique UNIQUE (title))
const DomainLive = Layer.mergeAll(
  SqlTransaction.layer,
  SqlOutbox.layer(),
  SqlRepository.layer(SharedList, {
    table: "lists",
    columns: Schema.Struct({ title: Schema.String }),
  }),
).pipe(Layer.provide(PgClient.layer({ url })));

const program = Transaction.atomically(Aggregate.send(SharedList, "l-1", new Rename({ title })));
```

- The statements use `INSERT … ON CONFLICT … DO NOTHING` and `RETURNING`, which PostgreSQL and SQLite 3.35+ run.
- A constraint is named as the driver reports it: PostgreSQL's constraint name, and on SQLite `table.column` for a unique constraint and the name of a `CHECK`. A violation the driver doesn't name (NOT NULL, a SQLite foreign key) is a defect.
- `SqlQueueOutbox` and `SqlIdempotency` commit with the command only when their store (`PersistedQueue.layerStoreSql`, `Persistence.layerSql`) runs on the same client.

## License

[MIT](LICENSE.md)
