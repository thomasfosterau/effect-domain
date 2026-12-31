// The entry the browser check bundles, as a page's main module: the
// fulfilment transaction on the in-memory backend, its outbox left on `globalThis`.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Aggregate, Transaction } from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import { Orders, Place, Reserve, Stock } from "./Fulfilment.ts";

const ports = Layer.mergeAll(
  Testing.repository(Orders),
  Testing.repository(Stock, { given: [["apple", { available: 5 }]] }),
).pipe(Layer.provideMerge(Testing.layer));

const placeOrder = Effect.fn("placeOrder")(function* (order: string, sku: string) {
  yield* Transaction.atomically(
    Effect.andThen(
      Aggregate.send(Orders, order, new Place({ sku, quantity: 2 })),
      Aggregate.send(Stock, sku, new Reserve({ order, quantity: 2 })),
    ),
  );
  const recorded = yield* Testing.recorded;

  return recorded.map(({ aggregate, id }) => `${aggregate}/${id}`);
});

Object.assign(globalThis, {
  outcome: Effect.runPromise(placeOrder("o-1", "apple").pipe(Effect.provide(ports))),
});
