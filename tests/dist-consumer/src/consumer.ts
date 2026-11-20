/**
 * A consumer's view of the package through its EMITTED declarations. Each
 * assertion is false against `any`, so a declaration that degrades fails
 * here. Never executed; type-checked only.
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expectTypeOf } from "vite-plus/test";
import { Aggregate, Decision, Transaction } from "@thomasfosterau/effect-domain";
import type {
  AggregateNotFound,
  TransientFailure,
  VersionConflict,
  AggregateAlreadyExists,
} from "@thomasfosterau/effect-domain/Errors";
import * as Testing from "@thomasfosterau/effect-domain/Testing";

class Opened extends Schema.TaggedClass<Opened, { readonly brand: unique symbol }>()("Opened", {
  owner: Schema.String,
}) {}
class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>()("Open", {
  owner: Schema.String,
}) {}
class Closed extends Schema.TaggedError<Closed, { readonly brand: unique symbol }>()(
  "Closed",
  {},
) {}

export const Account = Aggregate.make("Account", {
  id: Schema.String,
  state: Schema.Struct({ owner: Schema.String, isOpen: Schema.Boolean }),
  events: [Opened],
})
  .creates(Open, ({ owner }) =>
    Effect.succeed(Decision.accept({ owner, isOpen: true }, [new Opened({ owner })])),
  )
  .handles(Open, (state) =>
    state.isOpen ? Effect.succeed(Decision.unchanged) : Effect.fail(new Closed()),
  );

export const program = Transaction.atomically(
  Aggregate.execute(Account, "a-1", new Open({ owner: "ada" })),
);

expectTypeOf<Effect.Error<typeof program>>().toEqualTypeOf<
  Closed | AggregateNotFound | AggregateAlreadyExists | VersionConflict | TransientFailure
>();
expectTypeOf<Effect.Success<typeof program>["state"]>().toEqualTypeOf<{
  readonly owner: string;
  readonly isOpen: boolean;
}>();
expectTypeOf<Aggregate.CommandOf<typeof Account>>().toEqualTypeOf<Open>();

export const provided = program.pipe(
  Effect.provide(Testing.repository(Account).pipe(Layer.provideMerge(Testing.layer))),
);
expectTypeOf<Effect.Services<typeof provided>>().toEqualTypeOf<never>();
