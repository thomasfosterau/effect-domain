import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Aggregate, Decision, FieldRole, Type } from "@thomasfosterau/effect-domain";

export const Account = Type.make("Account", {
  fields: {
    email: Schema.String,
    handle: FieldRole.writeOnce(Schema.String),
    passwordHash: FieldRole.sensitive(Schema.String),
    createdAt: FieldRole.managed(Schema.Finite),
    nickname: Schema.optionalKey(Schema.String),
  },
});
/** Inherits every role, and narrows `handle` keeping its role. */
export const StaffAccount = Type.make("StaffAccount", {
  supertypes: [Account],
  fields: { handle: FieldRole.writeOnce(Schema.NonEmptyString), team: Schema.String },
});

class Opened extends Schema.TaggedClass<Opened, { readonly brand: unique symbol }>()("Opened", {
  email: Schema.String,
}) {}
class Changed extends Schema.TaggedClass<Changed, { readonly brand: unique symbol }>()(
  "Changed",
  {},
) {}

export class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>()(
  "Open",
  FieldRole.createInput(Account).fields,
) {}
export class Change extends Schema.TaggedClass<Change, { readonly brand: unique symbol }>()(
  "Change",
  FieldRole.updateInput(Account).fields,
) {}

/** A handler that ignores the update shape and rewrites the handle by hand. */
export class Rename extends Schema.TaggedClass<Rename, { readonly brand: unique symbol }>()(
  "Rename",
  { handle: Schema.String },
) {}

export const AccountAggregate = Aggregate.make("Account", {
  id: Schema.String,
  state: Account.instance,
  events: [Opened, Changed],
})
  .creates(Open, ({ _tag, ...input }) =>
    Effect.gen(function* () {
      const createdAt = yield* Clock.currentTimeMillis;
      const account = yield* FieldRole.create(Account, input, { createdAt });

      return Decision.accept(account, [new Opened({ email: input.email })]);
    }),
  )
  .handles(Change, (state, { _tag, ...patch }) =>
    Effect.map(FieldRole.update(Account, state, patch), (next) =>
      Decision.accept(next, [new Changed({})]),
    ),
  )
  .handles(Rename, (state, { handle }) => {
    const next = { ...state, fields: { ...state.fields, handle } };
    return Effect.as(
      FieldRole.checkTransition(Account, state.fields, next.fields),
      Decision.accept(next, [new Changed({})]),
    );
  });
