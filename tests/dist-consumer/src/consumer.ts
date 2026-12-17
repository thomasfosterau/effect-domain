/**
 * A consumer's view of the package through its EMITTED declarations. Each
 * assertion is false against `any`, so a declaration that degrades fails
 * here. Never executed; type-checked only.
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expectTypeOf } from "vite-plus/test";
import {
  Aggregate,
  Archive as Archiving,
  Audit,
  Correspondence,
  Decision,
  FieldRole,
  Ontology,
  Read,
  Relationship,
  Trait,
  Tenancy,
  Transaction,
  Type,
} from "@thomasfosterau/effect-domain";
import type {
  AggregateNotFound,
  TransientFailure,
  VersionConflict,
  AggregateAlreadyExists,
  InvalidRefinement,
  RelationshipOutOfRange,
  CrossTenantAccess,
  InstanceArchived,
  StoredStateInvalid,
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
  | Closed
  | AggregateNotFound
  | AggregateAlreadyExists
  | CrossTenantAccess
  | InstanceArchived
  | VersionConflict
  | StoredStateInvalid
  | TransientFailure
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

// Types and ontologies: inherited fields, extents and refinement keep their exact types.
const Agent = Type.make("Agent", { fields: { name: Schema.String } });
const Person = Type.make("Person", { supertypes: [Agent], fields: { born: Schema.String } });
const Organization = Type.make("Organization", { supertypes: [Agent] });
const agents = Ontology.make([Agent, Person, Organization]);

expectTypeOf<Type.FieldsOf<typeof Person>>().toEqualTypeOf<{
  readonly name: string;
  readonly born: string;
}>();
expectTypeOf<
  Schema.Schema.Type<ReturnType<typeof agents.instance<typeof Agent>>>["type"]
>().toEqualTypeOf<"Agent" | "Person" | "Organization">();

export const refined = Type.refine(Type.of(Agent, { name: "Ada" }), Person, { born: "1815" });
expectTypeOf(refined).toEqualTypeOf<
  Effect.Effect<Type.Instance<typeof Person>, InvalidRefinement>
>();

// Correspondences keep their strength, and annotating a field keeps its schema's type.
expectTypeOf(Correspondence.narrower("https://schema.org/Person")).toEqualTypeOf<
  Correspondence.Correspondence<"narrower">
>();
const Named = Type.make("Named", {
  correspondences: [Correspondence.equivalent("https://schema.org/Thing")],
  fields: {
    name: Schema.String.pipe(
      Correspondence.annotate(Correspondence.close("https://schema.org/name")),
    ),
  },
});
expectTypeOf<Type.FieldsOf<typeof Named>>().toEqualTypeOf<{ readonly name: string }>();
expectTypeOf(Correspondence.classesOf(Named)).toEqualTypeOf<ReadonlyArray<string>>();

// Field roles keep their compile-time marks through the emitted declarations.
const Member = Type.make("Member", {
  fields: {
    email: Schema.String,
    handle: FieldRole.writeOnce(Schema.String),
    createdAt: FieldRole.managed(Schema.String),
  },
});
expectTypeOf<FieldRole.CreateInput<typeof Member>>().toEqualTypeOf<{
  readonly email: string;
  readonly handle: string;
  readonly createdAt?: never;
}>();
expectTypeOf<FieldRole.UpdateInput<typeof Member>>().toEqualTypeOf<{
  readonly email?: string;
  readonly handle?: never;
  readonly createdAt?: never;
}>();

// Relationships: id fields typed by their id schema, and the rejection joins the error channel.
const Work = Type.make("Work", {
  fields: { creator: Relationship.one("Agent"), cites: Relationship.many("Work") },
});
const catalogue = Ontology.make([Agent, Person, Organization, Work]);
expectTypeOf<Type.FieldsOf<typeof Work>>().toEqualTypeOf<{
  readonly creator: string;
  readonly cites: ReadonlyArray<string>;
}>();
export const Works = Relationship.rejectOutOfRange(catalogue, Work)(Account);

// Reads: rows of a type's fields and computed fields, parameters, and a typed filter.
export const Citing = Read.make("Citing", {
  ontology: catalogue,
  type: Work,
  parameters: { creator: Schema.String },
  computed: (field) => ({ citations: field(Schema.Finite, (work) => work.cites.length) }),
}).where(({ creator }, work) => work.eq("creator", creator));
expectTypeOf<Read.RowOf<typeof Citing>>().toEqualTypeOf<{
  readonly id: string;
  readonly type: string;
  readonly creator: string;
  readonly cites: ReadonlyArray<string>;
  readonly citations: number;
}>();
expectTypeOf<Read.ParamsOf<typeof Citing>>().toEqualTypeOf<{ readonly creator: string }>();
export const citing: Layer.Layer<Read.For<"Citing">, never, Testing.MemoryBackend> = Testing.reads(
  Citing,
);
expectTypeOf<Aggregate.RejectionOf<typeof Works>>().toEqualTypeOf<
  Closed | RelationshipOutOfRange
>();

// A trait's fields, commands and events reach the including type and its aggregate.
class Archive extends Schema.TaggedClass<Archive, { readonly brand: unique symbol }>()(
  "Archive",
  {},
) {}
const Archivable = Trait.make("Archivable", {
  fields: { archived: Schema.Boolean },
}).handles(Archive, (instance) =>
  Effect.succeed(Decision.accept(Type.patch(instance, { archived: true }))),
);
const Ledger = Type.make("Ledger", { fields: { owner: Schema.String }, traits: [Archivable] });
expectTypeOf<Type.FieldsOf<typeof Ledger>>().toEqualTypeOf<{
  readonly archived: boolean;
  readonly owner: string;
}>();
export const Ledgers = Aggregate.forRoot(Ledger, {
  partition: Aggregate.partition(Ontology.make([Ledger]), { roots: [Ledger] }),
  id: Schema.String,
  events: [],
});
expectTypeOf<Aggregate.CommandOf<typeof Ledgers>>().toEqualTypeOf<Archive>();

// Stamped fields are kernel-managed, and a handler is never asked for them.
const Journal = Type.make("Journal", {
  fields: { name: Schema.String, ...Tenancy.fields, ...Audit.fields, ...Archiving.fields },
});
expectTypeOf<FieldRole.CreateInput<typeof Journal>>().toEqualTypeOf<{
  readonly name: string;
  readonly tenantId?: never;
  readonly createdAt?: never;
  readonly createdBy?: never;
  readonly updatedAt?: never;
  readonly updatedBy?: never;
  readonly archivedAt?: never;
}>();
expectTypeOf<FieldRole.StampedKeys<(typeof Journal)["fields"]>>().toEqualTypeOf<
  "tenantId" | "createdAt" | "createdBy" | "updatedAt" | "updatedBy" | "archivedAt"
>();
