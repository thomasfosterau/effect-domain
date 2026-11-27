import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Aggregate, Decision, Ontology, Relationship, Type } from "@thomasfosterau/effect-domain";

const Agent = Type.make("Agent", { fields: { name: Schema.String } });
export const Person = Type.make("Person", { supertypes: [Agent] });
export const Organization = Type.make("Organization", { supertypes: [Agent] });

/** Any agent may create a work, and a work may cite others. */
export const Work = Type.make("Work", {
  fields: {
    title: Schema.String,
    creator: Relationship.one("Agent", { inverse: "works" }),
    cites: Relationship.many("Work", { inverse: "citedBy" }),
  },
});
/** A book narrows its creator to a person. */
export const Book = Type.make("Book", {
  supertypes: [Work],
  fields: { creator: Relationship.one("Person", { inverse: "works" }) },
});

/** A reified relationship: a person's membership of an organization, with facts of its own. */
export const Membership = Type.make("Membership", {
  fields: {
    member: Relationship.one("Person", { inverse: "memberships" }),
    organization: Relationship.one("Organization", { inverse: "members" }),
    since: Schema.String,
  },
});

export const Catalogue = Ontology.make([Agent, Person, Organization, Work, Book, Membership]);

class Recorded extends Schema.TaggedClass<Recorded, { readonly brand: unique symbol }>()(
  "Recorded",
  {},
) {}

/** Enter any instance of a type's extent as given; the aggregate decodes it. */
export class Enter extends Schema.TaggedClass<Enter, { readonly brand: unique symbol }>()("Enter", {
  type: Schema.String,
  fields: Schema.Record(Schema.String, Schema.Unknown),
}) {}

const recording = <T extends typeof Agent | typeof Work | typeof Membership>(type: T) => {
  const state = Catalogue.instance(type);
  const decode = Schema.decodeUnknownSync(state);
  return Relationship.rejectOutOfRange(
    Catalogue,
    type,
  )(
    Aggregate.make(type.name, { id: Schema.String, state, events: [Recorded] }).creates(
      Enter,
      (entered) =>
        Effect.sync(() =>
          Decision.accept(decode({ type: entered.type, fields: entered.fields, statements: [] }), [
            new Recorded(),
          ]),
        ),
    ),
  );
};

export const Agents = recording(Agent);
export const Works = recording(Work);
export const Memberships = recording(Membership);
