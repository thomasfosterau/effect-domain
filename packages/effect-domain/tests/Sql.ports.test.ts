/**
 * The edges the contract suite doesn't reach: driver failures, an unnamed
 * constraint, and an outbox entry with no events.
 */
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { it } from "@effect/vitest";
import {
  SqlOutbox,
  SqlRepository,
  SqlTransaction,
  Transaction,
} from "@thomasfosterau/effect-domain";
import { TransientFailure } from "@thomasfosterau/effect-domain/Errors";
import { Outbox as OutboxPort } from "@thomasfosterau/effect-domain/Outbox";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DeadlockError, SqlError, SqlSyntaxError } from "effect/sql/SqlError";
import { describe, expect } from "vite-plus/test";
import { change } from "./fixtures/change.ts";
import { Counter, counterTable } from "./fixtures/SqlCounter.ts";

describe("fromSqlError", () => {
  it.effect("is TransientFailure for a retryable failure and a defect otherwise", () =>
    Effect.gen(function* () {
      const retryable = yield* Effect.flip(
        SqlTransaction.fromSqlError(
          new SqlError({ reason: new DeadlockError({ cause: "deadlock" }) }),
        ),
      );
      expect(Schema.is(TransientFailure)(retryable)).toBe(true);
      const fatal = yield* Effect.exit(
        SqlTransaction.fromSqlError(
          new SqlError({ reason: new SqlSyntaxError({ cause: "typo" }) }),
        ),
      );
      expect(Exit.hasDies(fatal)).toBe(true);
    }),
  );
});

const client = Layer.fresh(SqliteClient.layer({ filename: ":memory:" }));

describe("SqlRepository", () => {
  it.effect("dies for a broken constraint the driver doesn't name, such as NOT NULL", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE counters (id TEXT PRIMARY KEY, version INTEGER NOT NULL, title TEXT NOT NULL, count INTEGER NOT NULL, owner TEXT NOT NULL)`;
      const exit = yield* Effect.exit(
        Transaction.atomically(
          Counter.Repository.use((repo) =>
            repo.save({
              id: "c-1",
              expected: Option.none(),
              state: { title: "t", count: 0 },
              change,
            }),
          ),
        ),
      );
      expect(Exit.hasDies(exit)).toBe(true);
    }).pipe(
      Effect.provide(
        Layer.provideMerge(
          Layer.merge(SqlTransaction.layer, SqlRepository.layer(Counter, counterTable)),
          client,
        ),
      ),
    ),
  );
});

describe("Outbox", () => {
  it.effect("records nothing for an entry with no events", () =>
    Effect.gen(function* () {
      yield* SqlOutbox.createTable();
      yield* Transaction.atomically(
        OutboxPort.use((outbox) =>
          outbox.record({ aggregate: "Counter", id: "c-1", version: 0n, events: [] }),
        ),
      );
      const sql = yield* SqlClient.SqlClient;
      expect(yield* sql`SELECT * FROM effect_domain_outbox`).toHaveLength(0);
    }).pipe(
      Effect.provide(
        Layer.provideMerge(Layer.merge(SqlTransaction.layer, SqlOutbox.layer()), client),
      ),
    ),
  );
});
