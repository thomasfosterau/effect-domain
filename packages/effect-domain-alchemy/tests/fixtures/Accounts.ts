import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  Aggregate,
  Audit,
  Decision,
  FieldRole,
  Ontology,
  Tenancy,
  Type,
} from "@thomasfosterau/effect-domain";

export class Opened extends Schema.TaggedClass<Opened, { readonly brand: unique symbol }>()(
  "Opened",
  { owner: Schema.String },
) {}
export class Deposited extends Schema.TaggedClass<Deposited, { readonly brand: unique symbol }>()(
  "Deposited",
  { amount: Schema.Finite },
) {}
export class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>()("Open", {
  owner: Schema.String,
}) {}
export class Deposit extends Schema.TaggedClass<Deposit, { readonly brand: unique symbol }>()(
  "Deposit",
  { amount: Schema.Finite },
) {}
export class TooLarge extends Schema.TaggedError<TooLarge, { readonly brand: unique symbol }>()(
  "TooLarge",
  { max: Schema.Finite },
) {}

/** A plain aggregate: creates, updates, rejects and leaves unchanged. */
export const Account = Aggregate.make("Account", {
  id: Schema.String,
  state: Schema.Struct({ owner: Schema.String, balance: Schema.Finite }),
  events: [Opened, Deposited],
})
  .creates(Open, ({ owner }) =>
    Effect.succeed(Decision.accept({ owner, balance: 0 }, [new Opened({ owner })])),
  )
  .handles(Deposit, (state, { amount }) =>
    amount > 100
      ? Effect.fail(new TooLarge({ max: 100 }))
      : amount === 0
        ? Effect.succeed(Decision.unchanged)
        : Effect.succeed(
            Decision.accept({ ...state, balance: state.balance + amount }, [
              new Deposited({ amount }),
            ]),
          ),
  );

const Ledger = Type.make("Ledger", {
  fields: { name: Schema.String, ...Tenancy.fields, ...Audit.fields },
});

export class LedgerOpened extends Schema.TaggedClass<
  LedgerOpened,
  { readonly brand: unique symbol }
>()("LedgerOpened", { name: Schema.String }) {}
export class OpenLedger extends Schema.TaggedClass<OpenLedger, { readonly brand: unique symbol }>()(
  "OpenLedger",
  { name: Schema.String },
) {}

/** A rooted aggregate whose instances carry a tenant and audit stamps. */
export const Ledgers = Aggregate.forRoot(Ledger, {
  partition: Aggregate.partition(Ontology.make([Ledger]), { roots: [Ledger] }),
  id: Schema.String,
  events: [LedgerOpened],
}).creates(OpenLedger, ({ name }) =>
  Effect.map(FieldRole.create(Ledger, { name }, {}), (ledger) =>
    Decision.accept(ledger, [new LedgerOpened({ name })]),
  ),
);
