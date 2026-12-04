/**
 * Idempotency on SQLite with `Persistence.layerSql`: a key's result is stored
 * with the transaction that produced it, and only then replayed.
 */
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { it } from "@effect/vitest";
import {
  Aggregate,
  SqlIdempotency,
  SqlOutbox,
  SqlRepository,
  SqlTransaction,
  Transaction,
} from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Persistence from "effect/persistence/Persistence";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, expect } from "vite-plus/test";
import { Counter, counterTable, Increment, Open } from "./fixtures/SqlCounter.ts";

const live = Layer.mergeAll(
  SqlTransaction.layer,
  SqlOutbox.layer(),
  Persistence.layerSql,
  SqlRepository.layer(Counter, counterTable),
).pipe(Layer.provideMerge(Layer.fresh(SqliteClient.layer({ filename: ":memory:" }))));

const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE counters (id TEXT PRIMARY KEY, version INTEGER NOT NULL, title TEXT NOT NULL, count INTEGER NOT NULL)`;
    yield* SqlOutbox.createTable();
    return yield* effect;
  }).pipe(Effect.scoped, Effect.provide(live));

describe("Idempotency", () => {
  it.effect("runs a command once per key and replays its result", () =>
    provide(
      Effect.gen(function* () {
        const results = yield* SqlIdempotency.make({ storeId: "commands", success: Schema.BigInt });
        yield* Transaction.atomically(
          Aggregate.execute(Counter, "c-1", new Open({ title: "Visitors" })),
        );
        const increment = Transaction.atomically(
          results.once(
            "request-1",
            Effect.map(
              Aggregate.execute(Counter, "c-1", new Increment({ by: 1 })),
              ({ version }) => version,
            ),
          ),
        );
        expect(yield* increment).toBe(1n);
        expect(yield* increment).toBe(1n);
        const loaded = yield* Transaction.atomically(
          Counter.Repository.use((repo) => repo.load("c-1")),
        );
        expect(Option.map(loaded, ({ state }) => state.count)).toEqual(Option.some(1));
        expect(
          yield* Effect.flatMap(
            SqlClient.SqlClient,
            (sql) => sql`SELECT * FROM effect_domain_outbox`,
          ),
        ).toHaveLength(2);
      }),
    ),
  );

  it.effect("stores nothing when the work fails or the transaction rolls back (TX-001)", () =>
    provide(
      Effect.gen(function* () {
        const results = yield* SqlIdempotency.make({
          storeId: "counts",
          success: Schema.Finite,
          timeToLive: "1 hour",
        });
        const runs = yield* Ref.make(0);
        const count = Ref.updateAndGet(runs, (n) => n + 1);

        const failed = yield* Effect.exit(
          Transaction.atomically(
            results.once("k", Effect.andThen(count, Effect.fail("rejected" as const))),
          ),
        );
        expect(Exit.isFailure(failed)).toBe(true);

        const rolledBack = yield* Effect.exit(
          Transaction.atomically(
            Effect.andThen(results.once("k", count), Effect.fail("abandoned" as const)),
          ),
        );
        expect(Exit.isFailure(rolledBack)).toBe(true);

        expect(yield* Transaction.atomically(results.once("k", count))).toBe(3);
        expect(yield* Transaction.atomically(results.once("k", count))).toBe(3);
        expect(yield* Ref.get(runs)).toBe(3);
      }),
    ),
  );
});
