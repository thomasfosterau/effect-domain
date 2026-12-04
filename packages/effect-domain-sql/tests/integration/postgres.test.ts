/**
 * The contract suite on PostgreSQL, and the race only a server with
 * concurrent connections can show: two writers deciding on one version.
 */
import { Aggregate, Transaction as Domain } from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { Outbox, TableRepository, Transaction } from "../../src/index.ts";
import { Counter, counterTable, Increment, Open } from "../fixtures/Counter.ts";
import { suite } from "../suite.ts";
import { client } from "./client.ts";

describe("on PostgreSQL", () => {
  suite({ client, jsonType: "JSONB", uniqueTitle: "counters_title_unique" });
});

describe("the concurrent-writer race", () => {
  const ports = Layer.mergeAll(
    Transaction.layer,
    Outbox.layer(),
    TableRepository.layer(Counter, counterTable),
  );
  // Two runtimes, two pools: real transactions on separate connections.
  const first = ManagedRuntime.make(Layer.provideMerge(ports, client));
  const second = ManagedRuntime.make(Layer.provideMerge(ports, client));
  afterAll(async () => {
    await first.dispose();
    await second.dispose();
  });

  const reset = Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.andThen(
      sql`DELETE FROM counters WHERE id = 'raced'`,
      sql`DELETE FROM effect_domain_outbox WHERE aggregate_id = 'raced'`,
    ),
  );

  const execute = (command: Open | Increment) =>
    Domain.atomically(Aggregate.execute(Counter, "raced", command));

  it("ends in exactly one VersionConflict when two commands decide on one version (AGG-001)", async () => {
    await first.runPromise(reset);
    await first.runPromise(execute(new Open({ title: "Race" })));
    // The first updates version 0 to 1 and stays open; the second loads
    // version 0, decides, and blocks on the row lock until the first commits,
    // when its `version = 0` guard matches nothing.
    const { promise: firstWrote, resolve: wrote } = Promise.withResolvers<void>();
    const { promise: release, resolve: commit } = Promise.withResolvers<void>();
    const winner = first.runPromise(
      Domain.atomically(
        Effect.gen(function* () {
          const executed = yield* Aggregate.execute(Counter, "raced", new Increment({ by: 1 }));
          wrote();
          yield* Effect.tryPromise({
            try: () => release,
            catch: () => "release rejected" as const,
          });
          return executed.version;
        }),
      ),
    );
    await firstWrote;
    const loser = second.runPromiseExit(execute(new Increment({ by: 2 })));
    await new Promise((resolve) => setTimeout(resolve, 200));
    commit();
    expect(await winner).toBe(1n);
    expect(Option.map(Exit.findErrorOption(await loser), (error) => error._tag)).toEqual(
      Option.some("VersionConflict"),
    );
    const head = await first.runPromise(
      Domain.atomically(Counter.Repository.use((repo) => repo.load("raced"))),
    );
    expect(head).toEqual(Option.some({ state: { title: "Race", count: 1 }, version: 1n }));
  });

  it("ends in one VersionConflict when two writers create one id", async () => {
    await first.runPromise(reset);
    const { promise: firstWrote, resolve: wrote } = Promise.withResolvers<void>();
    const { promise: release, resolve: commit } = Promise.withResolvers<void>();
    const winner = first.runPromise(
      Domain.atomically(
        Effect.gen(function* () {
          yield* Aggregate.execute(Counter, "raced", new Open({ title: "First" }));
          wrote();
          yield* Effect.tryPromise({
            try: () => release,
            catch: () => "release rejected" as const,
          });
        }),
      ),
    );
    await firstWrote;
    const loser = second.runPromiseExit(execute(new Open({ title: "Second" })));
    await new Promise((resolve) => setTimeout(resolve, 200));
    commit();
    await winner;
    expect(Option.map(Exit.findErrorOption(await loser), (error) => error._tag)).toEqual(
      Option.some("VersionConflict"),
    );
  });
});
