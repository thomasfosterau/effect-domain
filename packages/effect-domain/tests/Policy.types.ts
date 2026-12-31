import { expectTypeOf } from "vite-plus/test";
import type * as Effect from "effect/Effect";
import {
  Policy,
  type Outbox,
  type Repository,
  type Transaction,
} from "@thomasfosterau/effect-domain";
import { Orders, type OutOfStock, Place, Placed, Reserve, Stock } from "./fixtures/Fulfilment.ts";

const reserveStock = Policy.on(Orders, Placed, ({ sku, quantity }, { id }) =>
  Policy.send(Stock, sku, new Reserve({ order: id, quantity })),
);

const run = Policy.run(
  reserveStock,
  Policy.send(Orders, "o-1", new Place({ sku: "a", quantity: 1 })),
);

// A reaction's rejections join the run's error channel, and its repository the requirements.
expectTypeOf<OutOfStock>().toExtend<Effect.Error<typeof run>>();
expectTypeOf<Policy.ReactionDepthExceeded>().toExtend<Effect.Error<typeof run>>();
expectTypeOf<Effect.Services<typeof run>>().toEqualTypeOf<
  Repository.For<"Order"> | Repository.For<"Stock"> | Outbox.Outbox | Transaction.InTransaction
>();

// @ts-expect-error: a reaction names an event of its own aggregate.
Policy.on(Stock, Placed, () => []);
