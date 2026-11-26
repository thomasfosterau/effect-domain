# @thomasfosterau/effect-domain-drizzle-pg

The `@thomasfosterau/effect-domain` ports on PostgreSQL, over [effect-drizzle-ext](https://github.com/thomasfosterau/effect-drizzle-ext): an all-or-nothing `Transaction` over its `transact`, aggregate repositories on version-chain leaves, and the outbox.

> [!CAUTION]
> Experimental, pre-1.0 and not yet published.

## Modules

| Import | What it is |
| --- | --- |
| `./Transaction` | `layer(database)`: `Transaction` over `makePgDatabase`'s `transact`, one transaction per `atomically` and a SAVEPOINT for a nested one. `fromDriverError` maps a driver failure to `TransientFailure` or a defect. |
| `./ChainRepository` | `layer(aggregate, { chain, CurrentTransaction, fromRow, toRow })`: the aggregate's repository on one leaf of `makeVersionChain`. The head version is the concurrency token, and a taken id, a moved head or a concurrent writer is `VersionConflict`; a named constraint violation is `ConstraintViolated`, which the aggregate maps to its own rejection. |
| `./Outbox` | `layer({ outbox, CurrentTransaction })`: `Outbox` over effect-drizzle-ext-pg's `makeOutbox(...).append`, one stream per instance (`<aggregate>:<id>`). |

## Usage

```ts skip-type-checking
import { makePgDatabase } from "@thomasfosterau/effect-drizzle-ext-pg/PgDatabase";
import { makeVersionChain } from "@thomasfosterau/effect-drizzle-ext-pg/Chain";
import { makeOutbox } from "@thomasfosterau/effect-drizzle-ext-pg/Outbox";
import { ChainRepository, Outbox, Transaction } from "@thomasfosterau/effect-domain-drizzle-pg";

const database = makePgDatabase({ relations, key: "Database" });
const { CurrentTransaction } = database;
const chain = makeVersionChain({ tree, tables, CurrentTransaction });

const DomainLive = Layer.mergeAll(
  Transaction.layer(database),
  ChainRepository.layer(SharedList, {
    chain: chain.sharedList,
    CurrentTransaction,
    fromRow: ({ state }) => decodeListState(state),
    toRow: (state) => state,
  }),
  Outbox.layer({ outbox: makeOutbox({ table: outbox, CurrentTransaction }), CurrentTransaction }),
).pipe(Layer.provide(database.layer));
```

A node id is the aggregate id's encoded string, so a derived tree's leaf needs a UUID id. `toRow` gives every column, since an absent key carries the previous value forward. Run the outbox's `drain` from a cron job or a queue consumer; see effect-drizzle-ext-pg's outbox guide.

## License

[MIT](LICENSE.md)
