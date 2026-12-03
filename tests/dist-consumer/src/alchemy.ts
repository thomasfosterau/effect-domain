/**
 * A consumer's view of `@thomasfosterau/effect-domain-alchemy` through its
 * EMITTED declarations: a converted aggregate's client keeps the aggregate's
 * commands, state and rejections. Never executed; type-checked only.
 */
import type * as AlchemyAggregateModule from "@alchemy.run/domain/Aggregate";
import { Aggregate, Decision } from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expectTypeOf } from "vite-plus/test";
import { AlchemyAggregate, AlchemyMessage } from "@thomasfosterau/effect-domain-alchemy";

class Opened extends Schema.TaggedClass<Opened, { readonly brand: unique symbol }>()("Opened", {
  owner: Schema.String,
}) {}
class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>()("Open", {
  owner: Schema.String,
}) {}

const Account = Aggregate.make("Account", {
  id: Schema.String,
  state: Schema.Struct({ owner: Schema.String }),
  events: [Opened],
}).creates(Open, ({ owner }) =>
  Effect.succeed(Decision.accept({ owner }, [new Opened({ owner })])),
);

export const AlchemyAccount = AlchemyAggregate.make(Account, { rejects: [] });

declare const client: AlchemyAggregateModule.Client<typeof AlchemyAccount.definition>;
const opened = client.send("a-1", new Open({ owner: "ada" }));
expectTypeOf<Effect.Error<typeof opened>>().toEqualTypeOf<AlchemyAggregate.KernelRejection>();
expectTypeOf<Effect.Success<ReturnType<typeof client.get>>>().toEqualTypeOf<
  Option.Option<{ readonly owner: string }>
>();
expectTypeOf(AlchemyMessage.event(Opened).tag).toEqualTypeOf<"Opened">();
