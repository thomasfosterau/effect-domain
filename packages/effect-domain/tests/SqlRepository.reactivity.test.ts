/**
 * A reactive read on SQLite: a committed save refreshes it, a rolled-back one
 * doesn't.
 */
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { it } from "@effect/vitest";
import {
  Aggregate,
  SqlOutbox,
  SqlRepository,
  SqlTransaction,
  Transaction,
} from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, expect } from "vite-plus/test";
import { Counter, counterTable, Increment, Open } from "./fixtures/SqlCounter.ts";

const live = Layer.mergeAll(
  SqlTransaction.layer,
  SqlOutbox.layer(),
  SqlRepository.layer(Counter, counterTable),
).pipe(
  Layer.provideMerge(Layer.fresh(SqliteClient.layer({ filename: ":memory:" }))),
  Layer.provideMerge(Reactivity.layer),
);

describe("Reactivity", () => {
  it("keys an instance by its aggregate's name", () => {
    expect(SqlRepository.keys(Counter, "c-1")).toEqual({ Counter: ["c-1"] });
  });

  it.effect("refreshes a reactive read when a save commits, and not when it rolls back", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE counters (id TEXT PRIMARY KEY, version INTEGER NOT NULL, title TEXT NOT NULL, count INTEGER NOT NULL)`;
      yield* SqlOutbox.createTable();
      yield* Transaction.atomically(
        Aggregate.execute(Counter, "c-1", new Open({ title: "Visitors" })),
      );

      const reads = yield* Ref.make(0);
      const read = Effect.andThen(
        Ref.update(reads, (count) => count + 1),
        Transaction.atomically(Counter.Repository.use((repo) => repo.load("c-1"))),
      );
      const counts = yield* Reactivity.query(
        Effect.map(
          Effect.orDie(read),
          Option.map(({ state }) => state.count),
        ),
        SqlRepository.keys(Counter, "c-1"),
      );
      expect(yield* Queue.take(counts)).toEqual(Option.some(0));

      yield* Effect.exit(
        Transaction.atomically(
          Effect.andThen(
            Aggregate.execute(Counter, "c-1", new Increment({ by: 5 })),
            Effect.fail("abandoned" as const),
          ),
        ),
      );
      yield* Transaction.atomically(Aggregate.execute(Counter, "c-1", new Increment({ by: 1 })));
      expect(yield* Queue.take(counts)).toEqual(Option.some(1));
      expect(yield* Ref.get(reads)).toBe(2);
    }).pipe(Effect.scoped, Effect.provide(live)),
  );
});
