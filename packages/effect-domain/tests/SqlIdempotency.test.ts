/**
 * Idempotency on SQLite with `Persistence.layerSql`: a key's result is stored
 * with the transaction that produced it, and only then replayed.
 */
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { it } from "@effect/vitest";
import {
  Aggregate,
  Audit,
  SqlIdempotency,
  SqlOutbox,
  SqlRepository,
  SqlTransaction,
  Tenancy,
  Transaction,
} from "@thomasfosterau/effect-domain";
import { CrossTenantAccess, IdempotencyConflict } from "@thomasfosterau/effect-domain/Errors";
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
        const results = yield* SqlIdempotency.make({
          storeId: "commands",
          success: Schema.BigInt,
          request: Increment,
        });
        yield* Transaction.atomically(
          Aggregate.execute(Counter, "c-1", new Open({ title: "Visitors" })),
        );
        const increment = Transaction.atomically(
          results.once(
            "request-1",
            new Increment({ by: 1 }),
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
          request: Schema.String,
          timeToLive: "1 hour",
        });
        const runs = yield* Ref.make(0);
        const count = Ref.updateAndGet(runs, (total) => total + 1);

        const failed = yield* Effect.exit(
          Transaction.atomically(
            results.once("k", "count", Effect.andThen(count, Effect.fail("rejected" as const))),
          ),
        );
        expect(Exit.isFailure(failed)).toBe(true);

        const rolledBack = yield* Effect.exit(
          Transaction.atomically(
            Effect.andThen(results.once("k", "count", count), Effect.fail("abandoned" as const)),
          ),
        );
        expect(Exit.isFailure(rolledBack)).toBe(true);

        expect(yield* Transaction.atomically(results.once("k", "count", count))).toBe(3);
        expect(yield* Transaction.atomically(results.once("k", "count", count))).toBe(3);
        expect(yield* Ref.get(runs)).toBe(3);
      }),
    ),
  );

  it.effect("scopes a key to its tenant and actor (IDEM-001)", () =>
    provide(
      Effect.gen(function* () {
        const results = yield* SqlIdempotency.make({
          storeId: "transfers",
          success: Schema.Finite,
          request: Schema.String,
        });
        const runs = yield* Ref.make(0);
        const transfer = Transaction.atomically(
          results.once(
            "same-key",
            "transfer",
            Ref.updateAndGet(runs, (count) => count + 1),
          ),
        );

        expect(yield* transfer.pipe(Tenancy.withTenant("acme"), Audit.withActor("ada"))).toBe(1);
        expect(yield* transfer.pipe(Tenancy.withTenant("acme"), Audit.withActor("ada"))).toBe(1);
        expect(yield* transfer.pipe(Tenancy.withTenant("globex"), Audit.withActor("ada"))).toBe(2);
        expect(yield* transfer.pipe(Tenancy.withTenant("acme"), Audit.withActor("bo"))).toBe(3);
        expect(yield* transfer).toBe(4);
        expect(yield* Ref.get(runs)).toBe(4);
      }),
    ),
  );

  it.effect("rejects a replay of a key for a different request (IDEM-001)", () =>
    provide(
      Effect.gen(function* () {
        const results = yield* SqlIdempotency.make({
          storeId: "payments",
          success: Schema.Finite,
          request: Schema.Struct({ amount: Schema.Finite }),
        });
        const runs = yield* Ref.make(0);
        const pay = (amount: number) =>
          Transaction.atomically(
            results.once(
              "k",
              { amount },
              Ref.updateAndGet(runs, (count) => count + 1),
            ),
          );

        expect(yield* pay(5)).toBe(1);
        const conflict = yield* Effect.flip(pay(500));
        expect(conflict).toEqual(new IdempotencyConflict({ storeId: "payments", key: "k" }));
        expect(yield* pay(5)).toBe(1);
        expect(yield* Ref.get(runs)).toBe(1);
      }),
    ),
  );

  it.effect("requires a tenant when told to (IDEM-001)", () =>
    provide(
      Effect.gen(function* () {
        const results = yield* SqlIdempotency.make({
          storeId: "scoped",
          success: Schema.Finite,
          request: Schema.String,
          requireTenant: true,
        });
        const runs = yield* Ref.make(0);
        const once = Transaction.atomically(
          results.once(
            "k",
            "r",
            Ref.updateAndGet(runs, (count) => count + 1),
          ),
        );

        const missing = yield* Effect.flip(once);
        expect(missing).toEqual(new CrossTenantAccess({ aggregate: "scoped", id: "" }));
        expect(yield* Ref.get(runs)).toBe(0);
        expect(yield* once.pipe(Tenancy.withTenant("acme"))).toBe(1);
      }),
    ),
  );
});
