import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Aggregate, Transaction } from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import { Orders, OutOfStock, Place, Reserve, Stock } from "./fixtures/Fulfilment.ts";

// A saga written in domain terms: placing an order reserves its stock, and
// both aggregates commit, with their events, in one transaction or not at all.

const placeOrder = (order: string, sku: string, quantity: number) =>
  Effect.gen(function* () {
    const placed = yield* Aggregate.execute(Orders, order, new Place({ sku, quantity }));
    // React to the order's own events, in the same transaction.
    yield* Effect.forEach(
      placed.events,
      (event) =>
        Aggregate.execute(Stock, event.sku, new Reserve({ order, quantity: event.quantity })),
      { concurrency: 1, discard: true },
    );
  });

const loadStock = (sku: string) =>
  Transaction.atomically(Stock.Repository.use((repository) => repository.load(sku)));
const loadOrder = (id: string) =>
  Transaction.atomically(Orders.Repository.use((repository) => repository.load(id)));

const backends = [
  ["interactive", Testing.layer],
  ["staged", Testing.layerStaged()],
] as const;

describe.each(backends)("a saga across aggregates on the %s backend", (_mode, backend) => {
  const ports = Layer.mergeAll(
    Testing.repository(Orders),
    Testing.repository(Stock, {
      given: [
        ["apple", { available: 5 }],
        ["pear", { available: 1 }],
      ],
    }),
  ).pipe(Layer.provideMerge(backend));

  it.effect("commits every aggregate and every event together (TX-001, AGG-002)", () =>
    Effect.gen(function* () {
      yield* Transaction.atomically(placeOrder("o-1", "apple", 2));
      expect(yield* loadOrder("o-1")).toMatchObject({ _tag: "Some", value: { version: 0n } });
      expect(yield* loadStock("apple")).toMatchObject({
        _tag: "Some",
        value: { state: { available: 3 }, version: 1n },
      });
      expect((yield* Testing.recorded).map(({ aggregate, id }) => `${aggregate}/${id}`)).toEqual([
        "Order/o-1",
        "Stock/apple",
      ]);
    }).pipe(Effect.provide(ports)),
  );

  it.effect("rolls back the earlier steps when a later one rejects (TX-001)", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(Transaction.atomically(placeOrder("o-1", "pear", 2)));
      expect(exit).toStrictEqual(Exit.fail(new OutOfStock({ available: 1 })));
      expect(yield* loadOrder("o-1")).toStrictEqual(Option.none());
      expect(yield* loadStock("pear")).toMatchObject({ _tag: "Some", value: { version: 0n } });
      expect(yield* Testing.recorded).toEqual([]);
    }).pipe(Effect.provide(ports)),
  );

  it.effect("keeps the saga when a nested step fails and is handled (savepoint)", () =>
    Effect.gen(function* () {
      yield* Transaction.atomically(
        Effect.gen(function* () {
          yield* placeOrder("o-1", "apple", 1);
          // An optional second order whose stock runs out: only its savepoint rolls back.
          yield* Transaction.atomically(placeOrder("o-2", "pear", 3)).pipe(
            Effect.catchTag("OutOfStock", () => Effect.void),
          );
        }),
      );
      expect(yield* loadOrder("o-1")).toMatchObject({ _tag: "Some" });
      expect(yield* loadOrder("o-2")).toStrictEqual(Option.none());
      expect((yield* Testing.recorded).map(({ id }) => id)).toEqual(["o-1", "apple"]);
    }).pipe(Effect.provide(ports)),
  );
});
