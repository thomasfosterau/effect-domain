import { expectTypeOf } from "vite-plus/test";
import type * as Effect from "effect/Effect";
import {
  Reaction,
  type Outbox,
  type Repository,
  type Transaction,
} from "@thomasfosterau/effect-domain";
import { Orders, type OutOfStock, Place, Placed, Reserve, Stock } from "./fixtures/Fulfilment.ts";

const reserveStock = Reaction.on(Orders, Placed, ({ sku, quantity }, { id }) =>
  Reaction.dispatch(Stock, sku, new Reserve({ order: id, quantity })),
);

const run = Reaction.run(
  reserveStock,
  Reaction.dispatch(Orders, "o-1", new Place({ sku: "a", quantity: 1 })),
);

// A reaction's rejections join the run's error channel, and its repository the requirements.
expectTypeOf<OutOfStock>().toExtend<Effect.Error<typeof run>>();
expectTypeOf<Reaction.ReactionDepthExceeded>().toExtend<Effect.Error<typeof run>>();
expectTypeOf<Effect.Services<typeof run>>().toEqualTypeOf<
  Repository.For<"Order"> | Repository.For<"Stock"> | Outbox.Outbox | Transaction.InTransaction
>();

// @ts-expect-error: a reaction names an event of its own aggregate.
Reaction.on(Stock, Placed, () => []);
