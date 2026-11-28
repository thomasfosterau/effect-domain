import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  Aggregate,
  Archive,
  Audit,
  Decision,
  FieldRole,
  Ontology,
  Tenancy,
  Type,
} from "@thomasfosterau/effect-domain";

export const Ledger = Type.make("Ledger", {
  fields: { name: Schema.String, ...Tenancy.fields, ...Audit.fields, ...Archive.fields },
});
export const Savings = Type.make("Savings", {
  supertypes: [Ledger],
  fields: { rate: Schema.Finite },
});

const partition = Aggregate.partition(Ontology.make([Ledger, Savings]), {
  roots: [Ledger],
});

class Opened extends Schema.TaggedClass<Opened, { readonly brand: unique symbol }>()("Opened", {
  name: Schema.String,
}) {}
class Renamed extends Schema.TaggedClass<Renamed, { readonly brand: unique symbol }>()("Renamed", {
  name: Schema.String,
}) {}

export class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>()("Open", {
  name: Schema.String,
}) {}
export class Rename extends Schema.TaggedClass<Rename, { readonly brand: unique symbol }>()(
  "Rename",
  { name: Schema.String },
) {}
/** A handler that tries to overwrite a stamp, which the commit replaces. */
export class Backdate extends Schema.TaggedClass<Backdate, { readonly brand: unique symbol }>()(
  "Backdate",
  {},
) {}

export const Ledgers = Aggregate.forRoot(Ledger, {
  partition,
  id: Schema.String,
  events: [Opened, Renamed, Archive.Archived, Archive.Restored],
})
  .creates(Open, ({ name }) =>
    Effect.map(FieldRole.create(Ledger, { name }, {}), (ledger) =>
      Decision.accept(ledger, [new Opened({ name })]),
    ),
  )
  .handles(Rename, (ledger, { name }) =>
    Effect.succeed(Decision.accept(Type.patch(ledger, { name }), [new Renamed({ name })])),
  )
  .handles(Backdate, (ledger) =>
    Effect.succeed(
      Decision.accept(
        Type.patch(ledger, { tenantId: "elsewhere", createdBy: Option.some("mallory") }),
        [],
      ),
    ),
  )
  .handles(Archive.Archive, Archive.archive)
  .handles(Archive.Restore, Archive.restore);
