/**
 * The aggregate the adapter fixtures share: an account opened by its owner.
 */
import { Aggregate, Decision } from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class Opened extends Schema.TaggedClass<Opened, { readonly brand: unique symbol }>()(
  "Opened",
  {
    owner: Schema.String,
  },
) {}
export class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>()("Open", {
  owner: Schema.String,
}) {}

export const Account = Aggregate.make("Account", {
  id: Schema.String,
  state: Schema.Struct({ owner: Schema.String }),
  events: [Opened],
}).creates(Open, ({ owner }) =>
  Effect.succeed(Decision.accept({ owner }, [new Opened({ owner })])),
);
