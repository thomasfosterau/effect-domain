import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Reaction, Transaction } from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import {
  Orders,
  OutOfStock,
  Place,
  Placed,
  Reserve,
  Reserved,
  Restock,
  Stock,
} from "./fixtures/Fulfilment.ts";

// When an order is placed, reserve its stock; when stock runs low, restock it.
const reserveStock = Reaction.on(Orders, Placed, ({ sku, quantity }, { id }) =>
  Reaction.dispatch(Stock, sku, new Reserve({ order: id, quantity })),
);
const restockWhenLow = (
  _reserved: Reserved,
  { id, state }: Reaction.Source<string, { readonly available: number }>,
) => (state.available < 2 ? [Reaction.dispatch(Stock, id, new Restock({ quantity: 10 }))] : []);
// A cycle: every reservation reserves again.
const reserveOnRestock = (_reserved: Reserved, { id }: Reaction.Source<string, unknown>) =>
  Reaction.dispatch(Stock, id, new Reserve({ order: "loop", quantity: 0 }));

const place = (order: string, sku: string, quantity: number) =>
  Reaction.dispatch(Orders, order, new Place({ sku, quantity }));

const loadStock = (sku: string) =>
  Transaction.atomically(Stock.Repository.use((repository) => repository.load(sku)));
const loadOrder = (id: string) =>
  Transaction.atomically(Orders.Repository.use((repository) => repository.load(id)));

const ports = Layer.mergeAll(
  Testing.repository(Orders),
  Testing.repository(Stock, {
    given: [
      ["apple", { available: 5 }],
      ["pear", { available: 1 }],
    ],
  }),
).pipe(Layer.provideMerge(Testing.layer));

describe("Reaction.run", () => {
  it.effect("runs the reactions to a command's events, and to theirs, in one transaction", () =>
    Effect.gen(function* () {
      const steps = yield* Transaction.atomically(
        Reaction.run(reserveStock.on(Stock, Reserved, restockWhenLow), place("o-1", "apple", 4)),
      );
      expect(steps.map(({ aggregate, depth }) => [aggregate, depth])).toEqual([
        ["Order", 0],
        ["Stock", 1],
        ["Stock", 2],
      ]);
      expect(yield* loadStock("apple")).toMatchObject({
        _tag: "Some",
        value: { state: { available: 11 }, version: 2n },
      });
      // The restock records no event, so only the first two steps reach the outbox.
      expect(
        (yield* Testing.recorded).map(({ aggregate, version }) => [aggregate, version]),
      ).toEqual([
        ["Order", 0n],
        ["Stock", 1n],
      ]);
    }).pipe(Effect.provide(ports)),
  );

  it.effect("runs no reaction to an event it does not name", () =>
    Effect.gen(function* () {
      const steps = yield* Transaction.atomically(
        Reaction.run(Reaction.on(Stock, Reserved, restockWhenLow), place("o-1", "apple", 4)),
      );
      expect(steps.map(({ aggregate }) => aggregate)).toEqual(["Order"]);
    }).pipe(Effect.provide(ports)),
  );

  it.effect("rolls back every step when a reaction's command rejects (TX-001)", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        Transaction.atomically(Reaction.run(reserveStock, place("o-1", "pear", 2))),
      );
      expect(exit).toStrictEqual(Exit.fail(new OutOfStock({ available: 1 })));
      expect(yield* loadOrder("o-1")).toStrictEqual(Option.none());
      expect(yield* Testing.recorded).toEqual([]);
    }).pipe(Effect.provide(ports)),
  );

  it.effect("fails ReactionDepthExceeded for a cycle, and writes nothing", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        Transaction.atomically(
          Reaction.run(
            reserveStock.on(Stock, Reserved, reserveOnRestock),
            place("o-1", "apple", 1),
            {
              maxDepth: 3,
            },
          ),
        ),
      );
      expect(exit).toStrictEqual(
        Exit.fail(new Reaction.ReactionDepthExceeded({ maxDepth: 3, aggregate: "Stock" })),
      );
      expect(yield* loadStock("apple")).toMatchObject({ _tag: "Some", value: { version: 0n } });
    }).pipe(Effect.provide(ports)),
  );

  it.effect("runs a saga on the staged backend when it reaches each instance once", () =>
    Effect.gen(function* () {
      yield* Transaction.atomically(Reaction.run(reserveStock, place("o-1", "apple", 1)));
      expect(yield* loadStock("apple")).toMatchObject({
        _tag: "Some",
        value: { state: { available: 4 }, version: 1n },
      });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Testing.repository(Orders),
          Testing.repository(Stock, { given: [["apple", { available: 5 }]] }),
        ).pipe(Layer.provideMerge(Testing.layerStaged())),
      ),
    ),
  );
});
