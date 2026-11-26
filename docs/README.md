# effect-domain guide

How the kernel models a domain, what each port promises, and how the adapters fill them. Each export's doc comment is its reference.

## The rules the design follows

1. **The database is the source of truth.** An aggregate is loaded from and saved to the application's own tables through its `Repository`. Events are a by-product recorded in the outbox, never the record; nothing replays them to rebuild state.
2. **The consistency boundary is a transaction, not an actor.** `Transaction.atomically(work)` is all or nothing (`TX-001`) and has no change tracking or deferred flush: every write goes straight to the backend inside the open transaction. One command per transaction is the default; a JSON:API `atomic:operations` request or a legation push batch runs all its commands in one.
3. **The kernel is backend-free.** It imports only `effect`, so `decide` runs in the browser against a client replica and again on the server against the database.
4. **JSON:API is a transfer layer.** Resources stay hand-written; an adapter maps them to commands and an aggregate's state back to a resource.
5. **legation can use the kernel but never depends on it.** A command is one more way to write a legation mutation.
6. **Versioned, hierarchical models are first-class.** An aggregate can live on an effect-drizzle-ext version chain or tree, with the chain's head version as its concurrency token.

## Aggregates

`Aggregate.make(name, { id, state, events })` defines an aggregate; `.creates(Command, decide)` and `.handles(Command, decide)` register its commands. Each handler is an Effect with no requirements:

- A **creating** handler gets the command and `{ id }` and returns `Decision.accept(state, events)`. It fails `AggregateAlreadyExists` when the id is taken.
- An **updating** handler gets the current state, the command and `{ id }`, and returns `Decision.accept(state, events)` or `Decision.unchanged`. It fails `AggregateNotFound` when there is no instance.
- A **rejection** is the handler's own failure: any `Schema.TaggedError`. It is part of `Aggregate.execute`'s typed error channel.
- A **constraint rejection** is declared with `.onConstraint(name, (violation, { id, state }) => rejection)`, for a check only the database can make race-free, such as a unique slug: `decide` has no requirements, so it cannot query. When a save fails `ConstraintViolated` for `name`, `execute` fails with the aggregate's rejection instead (`AGG-003`), and it joins the typed error channel like a handler's. A violation of an undeclared constraint is a defect.

`decide` returns the next state and the events together, so there is no `evolve` to keep in step with it.

## Executing a command

`Aggregate.execute(aggregate, id, command)` runs inside the caller's transaction:

1. Load the instance through `aggregate.Repository`.
2. Run the command's handler. A rejection fails the effect.
3. Save the next state with the loaded version as the expected one (`AGG-001`). A lost race fails `VersionConflict`; a broken constraint fails the rejection declared for it (`AGG-003`).
4. Encode the events with the aggregate's event schemas and record them in the `Outbox` in the same transaction (`AGG-002`).

Any failure rolls back everything the enclosing `atomically` wrote.

## The ports

| Port | Contract |
| --- | --- |
| `Transaction` | `atomically(work)` commits all of `work`'s writes or none; nesting is a savepoint; two writers saving one instance at the same expected version cannot both commit. Backend failures are `TransientFailure`. A backend that cannot honour this does not qualify. |
| `Repository` (one per aggregate, `aggregate.Repository`) | `load(id)` returns the state and version, or `none`. `save({ id, expected, state })` writes the next version (`0n` for a new instance), failing `VersionConflict` when the stored version is not `expected`, and `ConstraintViolated { constraint, table, detail }` when the state breaks another constraint the backend enforces. Both require `InTransaction` (`TX-002`). |
| `Outbox` | `record(entry)` stores one command's encoded events in the open transaction. A drain publishes entries in version order per stream; consumers dedupe on `(aggregate, id, version, index)`. |

`@thomasfosterau/effect-domain/Testing` fills all three in memory: `Testing.layer` provides `Transaction` and `Outbox`, `Testing.repository(aggregate, { given, unique })` provides a repository (`unique` names the state fields each simulated unique constraint covers), and `Testing.recorded` reads the outbox.

## Adapters

| Package | Fills |
| --- | --- |
| [`@thomasfosterau/effect-domain-drizzle-pg`](../packages/effect-domain-drizzle-pg/README.md) | `Transaction` over effect-drizzle-ext's `transact` (SAVEPOINT nesting); repositories on version-chain leaves, where `save` appends version N+1 and a moved head or a concurrent writer's `(id, version)` collision is `VersionConflict`, and a named unique, foreign key, check or exclusion violation is `ConstraintViolated`; `Outbox` over effect-drizzle-ext-pg's outbox table. |

### Planned

| Package | Fills |
| --- | --- |
| `@thomasfosterau/effect-domain-jsonapi` | Maps effect-jsonapi create, update, delete and atomic operations to commands, and an aggregate's state to a hand-written resource. |
| `@thomasfosterau/effect-domain-legation` | Wraps a command as a legation mutation: `decide` runs offline against the replica, then authoritatively on the server; a rejection is a permanent rejection, `VersionConflict` and `TransientFailure` transient ones. |
