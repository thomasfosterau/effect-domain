/**
 * The queue outbox on SQLite: an accepted command's entry reaches a worker,
 * and a rolled-back one never does.
 */
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { it } from "@effect/vitest";
import {
  Aggregate,
  SqlQueueOutbox,
  SqlRepository,
  SqlTransaction,
  Transaction,
} from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PersistedQueue from "effect/persistence/PersistedQueue";
import * as SqlClient from "effect/sql/SqlClient";
import { DeadlockError, SqlError } from "effect/sql/SqlError";
import { describe, expect } from "vite-plus/test";
import { Counter, counterTable, Increment, Open } from "./fixtures/SqlCounter.ts";

const client = Layer.fresh(SqliteClient.layer({ filename: ":memory:" }));
const factory = PersistedQueue.layer.pipe(
  Layer.provide(PersistedQueue.layerStoreSql({ tableName: "effect_domain_queue" })),
);
const live = Layer.mergeAll(
  SqlTransaction.layer,
  SqlQueueOutbox.layer(),
  SqlRepository.layer(Counter, counterTable),
).pipe(Layer.provideMerge(factory), Layer.provideMerge(client));

const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE counters (id TEXT PRIMARY KEY, version INTEGER NOT NULL, title TEXT NOT NULL, count INTEGER NOT NULL)`;
    return yield* effect;
  }).pipe(Effect.provide(live));

const queued = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql`SELECT id FROM effect_domain_queue`,
);

describe("QueueOutbox", () => {
  it.effect("offers an accepted command's entry for a worker to take", () =>
    provide(
      Effect.gen(function* () {
        yield* Transaction.atomically(
          Aggregate.execute(Counter, "c-1", new Open({ title: "Visitors" })),
        );
        yield* Transaction.atomically(Aggregate.execute(Counter, "c-1", new Increment({ by: 2 })));
        const queue = yield* SqlQueueOutbox.queue();
        const first = yield* queue.take(Effect.succeed);
        const second = yield* queue.take(Effect.succeed);
        expect([first, second]).toEqual([
          {
            aggregate: "Counter",
            id: "c-1",
            version: 0n,
            events: [{ _tag: "Opened", payload: { _tag: "Opened", title: "Visitors" } }],
          },
          {
            aggregate: "Counter",
            id: "c-1",
            version: 1n,
            events: [{ _tag: "Incremented", payload: { _tag: "Incremented", by: 2 } }],
          },
        ]);
      }),
    ),
  );

  it.effect("enqueues nothing for a transaction that rolls back (AGG-002)", () =>
    provide(
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          Transaction.atomically(
            Effect.andThen(
              Aggregate.execute(Counter, "c-1", new Open({ title: "Visitors" })),
              Effect.fail("abandoned" as const),
            ),
          ),
        );
        expect(Exit.isFailure(exit)).toBe(true);
        expect(yield* queued).toHaveLength(0);
        yield* Transaction.atomically(
          Aggregate.execute(Counter, "c-1", new Open({ title: "Visitors" })),
        );
        expect(yield* queued).toHaveLength(1);
      }),
    ),
  );

  const failingStore = (cause: unknown) =>
    Layer.succeed(PersistedQueue.PersistedQueueStore, {
      offer: () =>
        Effect.fail(new PersistedQueue.PersistedQueueError({ message: "offer failed", cause })),
      take: () => Effect.never,
      cleanup: () => Effect.void,
    });
  const offer = (cause: unknown) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE counters (id TEXT PRIMARY KEY, version INTEGER NOT NULL, title TEXT NOT NULL, count INTEGER NOT NULL)`;
      return yield* Effect.exit(
        Transaction.atomically(Aggregate.execute(Counter, "c-1", new Open({ title: "Visitors" }))),
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          SqlTransaction.layer,
          SqlQueueOutbox.layer(),
          SqlRepository.layer(Counter, counterTable),
        ).pipe(
          Layer.provideMerge(PersistedQueue.layer.pipe(Layer.provide(failingStore(cause)))),
          Layer.provideMerge(client),
        ),
      ),
    );

  it.effect("fails TransientFailure when the store's driver failure is retryable", () =>
    Effect.map(offer(new SqlError({ reason: new DeadlockError({ cause: "deadlock" }) })), (exit) =>
      expect(Exit.findErrorOption(exit).pipe(Option.map((failure) => failure._tag))).toEqual(
        Option.some("TransientFailure"),
      ),
    ),
  );

  it.effect("dies for any other store failure", () =>
    Effect.map(offer("disk full"), (exit) => expect(Exit.hasDies(exit)).toBe(true)),
  );
});
