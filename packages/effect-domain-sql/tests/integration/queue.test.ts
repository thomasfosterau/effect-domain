/**
 * The queue outbox on PostgreSQL: the offer joins the command's transaction,
 * so a rolled-back command enqueues nothing and a committed one reaches a
 * worker.
 */
import { it } from "@effect/vitest";
import { Aggregate, Transaction as Domain } from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as PersistedQueue from "effect/persistence/PersistedQueue";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, expect } from "vite-plus/test";
import { QueueOutbox, TableRepository, Transaction } from "../../src/index.ts";
import { Counter, counterTable, Open } from "../fixtures/Counter.ts";
import { client } from "./client.ts";

const live = Layer.mergeAll(
  Transaction.layer,
  QueueOutbox.layer({ name: "queue-test" }),
  TableRepository.layer(Counter, counterTable),
).pipe(
  Layer.provideMerge(
    PersistedQueue.layer.pipe(
      Layer.provide(PersistedQueue.layerStoreSql({ tableName: "effect_domain_queue" })),
    ),
  ),
  Layer.provideMerge(client),
);

describe("QueueOutbox on PostgreSQL", () => {
  it.effect("enqueues only what commits", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DROP TABLE IF EXISTS counters`;
      yield* sql`CREATE TABLE counters (id TEXT PRIMARY KEY, version BIGINT NOT NULL, title TEXT NOT NULL, count INTEGER NOT NULL)`;
      const exit = yield* Effect.exit(
        Domain.atomically(
          Effect.andThen(
            Aggregate.execute(Counter, "q-1", new Open({ title: "Rolled back" })),
            Effect.fail("abandoned" as const),
          ),
        ),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      yield* Domain.atomically(Aggregate.execute(Counter, "q-1", new Open({ title: "Kept" })));
      const queue = yield* QueueOutbox.queue({ name: "queue-test" });
      const entry = yield* queue.take(Effect.succeed);
      expect(entry.events).toEqual([
        { _tag: "Opened", payload: { _tag: "Opened", title: "Kept" } },
      ]);
      const rows = yield* sql`SELECT id FROM effect_domain_queue WHERE queue_name = 'queue-test'`;
      expect(rows).toHaveLength(1);
    }).pipe(Effect.provide(live)),
  );
});
