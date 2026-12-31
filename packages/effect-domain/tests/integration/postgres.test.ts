/**
 * The contract suite on PostgreSQL, and the race only a server with
 * concurrent connections can show: two writers deciding on one version.
 */
import {
  Aggregate,
  SqlOutbox,
  SqlRepository,
  SqlTransaction,
  Transaction,
} from "@thomasfosterau/effect-domain";
import { it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, expect } from "vite-plus/test";
import { Counter, counterTable, Increment, Open } from "../fixtures/SqlCounter.ts";
import { suite } from "../Sql.suite.ts";
import { client } from "./client.ts";

describe("on PostgreSQL", () => {
  suite({ client, jsonType: "JSONB", uniqueTitle: "counters_title_unique" });
});

describe("the concurrent-writer race", () => {
  const ports = Layer.mergeAll(
    SqlTransaction.layer,
    SqlOutbox.layer(),
    SqlRepository.layer(Counter, counterTable),
  );
  /** A pool of its own, so two connections hold real transactions side by side. */
  const connection = Layer.build(Layer.provideMerge(ports, Layer.fresh(client)));

  const reset = Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.andThen(
      sql`DELETE FROM counters WHERE id = 'raced'`,
      sql`DELETE FROM effect_domain_outbox WHERE aggregate_id = 'raced'`,
    ),
  );

  const execute = (command: Open | Increment) =>
    Transaction.atomically(Aggregate.execute(Counter, "raced", command));

  /** Succeeds once another backend in this database waits on a lock, polling for up to ten seconds. */
  const awaitBlockedWriter = Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{ readonly n: number }>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`,
  ).pipe(
    Effect.filterOrFail(
      (rows) => Option.exists(Option.fromNullishOr(rows[0]), ({ n: count }) => count > 0),
      () => "no writer is blocked on a lock" as const,
    ),
    Effect.retry({ schedule: Schedule.spaced("5 millis"), times: 2_000 }),
  );

  /**
   * Runs `first` on one connection and holds its transaction open, starts
   * `second` on another, and commits the first only once the second is
   * blocked on the first's row lock. Returns both outcomes.
   */
  const race = (first: Open | Increment, second: Open | Increment) =>
    Effect.gen(function* () {
      const one = yield* connection;
      const other = yield* connection;
      const wrote = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const winner = yield* Transaction.atomically(
        Effect.tap(Aggregate.execute(Counter, "raced", first), () =>
          Effect.andThen(Deferred.succeed(wrote, undefined), Deferred.await(release)),
        ),
      ).pipe(Effect.provideContext(one), Effect.forkChild);
      yield* Deferred.await(wrote);
      const loser = yield* execute(second).pipe(
        Effect.provideContext(other),
        Effect.exit,
        Effect.forkChild,
      );
      yield* awaitBlockedWriter.pipe(Effect.provideContext(one));
      yield* Deferred.succeed(release, undefined);

      return { winner: yield* Fiber.join(winner), loser: yield* Fiber.join(loser) };
    });

  const failureTag = <A, E extends { readonly _tag: string }>(exit: Exit.Exit<A, E>) =>
    Option.map(Exit.findErrorOption(exit), (error) => error._tag);

  it.live(
    "ends in exactly one VersionConflict when two commands decide on one version (AGG-001)",
    () =>
      Effect.gen(function* () {
        const setup = yield* connection;
        yield* Effect.andThen(reset, execute(new Open({ title: "Race" }))).pipe(
          Effect.provideContext(setup),
        );
        // The first updates version 0 to 1 and stays open; the second loads
        // version 0, decides, and blocks on the row lock until the first commits,
        // when its `version = 0` guard matches nothing.
        const { winner, loser } = yield* race(new Increment({ by: 1 }), new Increment({ by: 2 }));
        expect(winner.version).toBe(1n);
        expect(failureTag(loser)).toEqual(Option.some("VersionConflict"));
        const head = yield* Transaction.atomically(
          Counter.Repository.use((repo) => repo.load("raced")),
        ).pipe(Effect.provideContext(setup));
        expect(head).toEqual(Option.some({ state: { title: "Race", count: 1 }, version: 1n }));
      }),
  );

  it.live("ends in one VersionConflict when two writers create one id", () =>
    Effect.gen(function* () {
      yield* reset.pipe(Effect.provideContext(yield* connection));
      const { loser } = yield* race(new Open({ title: "First" }), new Open({ title: "Second" }));
      expect(failureTag(loser)).toEqual(Option.some("VersionConflict"));
    }),
  );
});
