import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Aggregate, Decision, OpenStatement, Ontology, Type } from "@thomasfosterau/effect-domain";

export const Agent = Type.make("Agent", { fields: { name: Schema.String } });
export const Person = Type.make("Person", {
  supertypes: [Agent],
  fields: { birthDate: Schema.optionalKey(Schema.String) },
});
export const Organization = Type.make("Organization", {
  supertypes: [Agent],
  fields: { founded: Schema.optionalKey(Schema.String) },
});
export const Author = Type.make("Author", {
  supertypes: [Person],
  fields: { pseudonym: Schema.String },
});
/** A diamond: both supertypes inherit `name` from `Agent`. */
export const SoleTrader = Type.make("SoleTrader", {
  supertypes: [Person, Organization],
  fields: { abn: Schema.String },
});

export const Agents = Ontology.make([Agent, Person, Organization, Author, SoleTrader]);

class Registered extends Schema.TaggedClass<Registered, { readonly brand: unique symbol }>()(
  "Registered",
  { name: Schema.String },
) {}
class Refined extends Schema.TaggedClass<Refined, { readonly brand: unique symbol }>()("Refined", {
  from: Schema.String,
  to: Schema.String,
}) {}
class Imported extends Schema.TaggedClass<Imported, { readonly brand: unique symbol }>()(
  "Imported",
  { count: Schema.Int },
) {}

export class Register extends Schema.TaggedClass<Register, { readonly brand: unique symbol }>()(
  "Register",
  { name: Schema.String },
) {}
export class BecomePerson extends Schema.TaggedClass<
  BecomePerson,
  { readonly brand: unique symbol }
>()("BecomePerson", { birthDate: Schema.optionalKey(Schema.String) }) {}
export class BecomeAuthor extends Schema.TaggedClass<
  BecomeAuthor,
  { readonly brand: unique symbol }
>()("BecomeAuthor", { pseudonym: Schema.String }) {}
export class Import extends Schema.TaggedClass<Import, { readonly brand: unique symbol }>()(
  "Import",
  { statements: OpenStatement.Statements },
) {}

const refined = (from: { readonly type: string }, to: typeof AgentState.Type) =>
  Decision.accept(to, [new Refined({ from: from.type, to: to.type })]);

const AgentState = Agents.instance(Agent);

/** One aggregate over the `Agent` extent, so refinement keeps the id and its history. */
export const AgentAggregate = Aggregate.make("Agent", {
  id: Schema.String,
  state: AgentState,
  events: [Registered, Refined, Imported],
})
  .creates(Register, ({ name }) =>
    Effect.succeed(Decision.accept(Type.of(Agent, { name }), [new Registered({ name })])),
  )
  .handles(BecomePerson, (state, { birthDate }) =>
    Effect.map(Type.refine(state, Person, birthDate === undefined ? {} : { birthDate }), (next) =>
      refined(state, next),
    ),
  )
  .handles(BecomeAuthor, (state, { pseudonym }) =>
    Effect.map(Type.refine(state, Author, { pseudonym }), (next) => refined(state, next)),
  )
  .handles(Import, (state, { statements }) => {
    const merged = OpenStatement.merge(state.statements, statements);
    return Effect.succeed(
      merged.length === state.statements.length
        ? Decision.unchanged
        : Decision.accept({ ...state, statements: merged }, [
            new Imported({ count: merged.length - state.statements.length }),
          ]),
    );
  });
