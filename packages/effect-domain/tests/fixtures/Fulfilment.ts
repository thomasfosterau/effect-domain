import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Aggregate, Decision } from "@thomasfosterau/effect-domain";

// Two aggregates one transaction spans: an order, and the stock its lines reserve.

export class Placed extends Schema.TaggedClass<Placed, { readonly brand: unique symbol }>()(
  "Placed",
  {
    sku: Schema.String,
    quantity: Schema.Int,
  },
) {}
export class Reserved extends Schema.TaggedClass<Reserved, { readonly brand: unique symbol }>()(
  "Reserved",
  { order: Schema.String, quantity: Schema.Int },
) {}

export class Place extends Schema.TaggedClass<Place, { readonly brand: unique symbol }>()("Place", {
  sku: Schema.String,
  quantity: Schema.Int,
}) {}
export class Reserve extends Schema.TaggedClass<Reserve, { readonly brand: unique symbol }>()(
  "Reserve",
  { order: Schema.String, quantity: Schema.Int },
) {}

export class Restock extends Schema.TaggedClass<Restock, { readonly brand: unique symbol }>()(
  "Restock",
  { quantity: Schema.Int },
) {}

export class OutOfStock extends Schema.TaggedError<OutOfStock, { readonly brand: unique symbol }>()(
  "OutOfStock",
  { available: Schema.Int },
) {}

export const Orders = Aggregate.make("Order", {
  id: Schema.String,
  state: Schema.Struct({ sku: Schema.String, quantity: Schema.Int }),
  events: [Placed],
}).creates(Place, ({ sku, quantity }) =>
  Effect.succeed(Decision.accept({ sku, quantity }, [new Placed({ sku, quantity })])),
);

export const Stock = Aggregate.make("Stock", {
  id: Schema.String,
  state: Schema.Struct({ available: Schema.Int }),
  events: [Reserved],
})
  .handles(Reserve, ({ available }, { order, quantity }) =>
    quantity > available
      ? Effect.fail(new OutOfStock({ available }))
      : Effect.succeed(
          Decision.accept({ available: available - quantity }, [new Reserved({ order, quantity })]),
        ),
  )
  .handles(Restock, ({ available }, { quantity }) =>
    Effect.succeed(Decision.accept({ available: available + quantity })),
  );
