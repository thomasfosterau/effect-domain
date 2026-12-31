/**
 * The platform on PostgreSQL, and what only two connections can show: a second
 * writer waits for the lock on an instance's stream, then decides on what the
 * first one left.
 */
import * as Transaction from "@thomasfosterau/effect-domain/Transaction";
import { it } from "@effect/vitest";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { describe, expect } from "vite-plus/test";
import { fresh, platform, suite } from "../DomainPlatform.sql.ts";
import * as Bank from "../fixtures/Bank.ts";
import { client } from "./client.ts";
import { awaitBlockedWriter } from "./locks.ts";

const driver = { client, jsonType: "JSONB" };

describe("on PostgreSQL", () => {
  suite(driver);
});

describe("two servers on one database", () => {
  const BankLive = Bank.Bank.layer(Bank.FeesLive);
  /** Empties the tables; `joining` is another server, started once they are there. */
  const starting = Layer.provideMerge(BankLive, fresh(driver));
  const joining = Layer.provideMerge(BankLive, Layer.provideMerge(platform, Layer.fresh(client)));
  type Server = Layer.Success<typeof starting>;

  const deposit = (id: string, amount: number, commandId?: string) =>
    Effect.flatMap(Bank.Account, (accounts) =>
      accounts.send(new Bank.Deposit({ id, amount }), {
        ...(commandId !== undefined && { commandId }),
      }),
    );
  const balance = (id: string) =>
    Effect.flatMap(Bank.Account, (accounts) =>
      Effect.map(accounts.get(id), (state) => state.balance),
    );
  const draw = (from: string, cover: string, amount: number) =>
    Effect.flatMap(Bank.Draws, (draws) => draws.send(new Bank.Draw({ from, cover, amount })));

  /** Run `held` and keep its transaction open until `waiting`, on the other server, is blocked. */
  const race = <A, E, B, E2>(
    [one, other]: readonly [Context.Context<Server>, Context.Context<Server>],
    held: Effect.Effect<A, E, Server>,
    waiting: Effect.Effect<B, E2, Server>,
  ) =>
    Effect.gen(function* () {
      const ran = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const winner = yield* Transaction.atomically(
        Effect.tap(held, () =>
          Effect.andThen(Deferred.succeed(ran, undefined), Deferred.await(release)),
        ),
      ).pipe(Effect.provideContext(one), Effect.forkChild);
      yield* Deferred.await(ran);
      const second = yield* waiting.pipe(
        Effect.provideContext(other),
        Effect.exit,
        Effect.forkChild,
      );
      yield* awaitBlockedWriter.pipe(Effect.provideContext(one));
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(winner);
      return yield* Effect.flatten(Fiber.join(second));
    });

  const servers = Effect.flatMap(Layer.build(starting), (one) =>
    Effect.map(Layer.build(joining), (other) => [one, other] as const),
  );

  it.live(
    "a command waits for one on the same instance, then decides on what it left (AGG-001)",
    () =>
      Effect.gen(function* () {
        const both = yield* servers;
        const receipt = yield* race(both, deposit("a", 10), deposit("a", 5));
        expect([receipt.version, receipt.reply.balance]).toEqual([2, 15]);
      }),
  );

  it.live("two sends of one command id at once are one command (IDEM-002)", () =>
    Effect.gen(function* () {
      const both = yield* servers;
      const receipt = yield* race(both, deposit("a", 10, "same"), deposit("a", 10, "same"));
      expect(receipt.version).toBe(1);
      expect(yield* balance("a").pipe(Effect.provideContext(both[0]))).toBe(10);
    }),
  );

  it.live("a command waits for a decision that only read its instance (READ-002)", () =>
    Effect.gen(function* () {
      const both = yield* servers;
      yield* deposit("a", 50).pipe(Effect.provideContext(both[0]));
      yield* deposit("b", 50).pipe(Effect.provideContext(both[0]));
      // Together they cover 100 once: the second decision must see the first.
      const refused = yield* Effect.flip(race(both, draw("a", "b", 100), draw("b", "a", 100)));
      expect(refused).toEqual(new Bank.Insufficient({ balance: 50 }));
    }),
  );
});
