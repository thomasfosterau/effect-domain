import * as Schema from "effect/Schema";
import { expectTypeOf } from "vite-plus/test";
import { Type } from "@thomasfosterau/effect-domain";
import { Agent, Agents, Author, Person } from "./fixtures/Agents.ts";

// A subtype inherits its supertypes' fields, with their optionality.
expectTypeOf<Type.FieldsOf<typeof Author>>().toEqualTypeOf<{
  readonly name: string;
  readonly birthDate?: string;
  readonly pseudonym: string;
}>();

// Narrowing an inherited field type-checks; widening it does not.
export const Named = Type.make("Named", {
  supertypes: [Agent],
  fields: { name: Schema.NonEmptyString },
});
// @ts-expect-error `name` widens Agent's string to string | boolean.
export const Widened = Type.make("Widened", {
  supertypes: [Agent],
  fields: { name: Schema.Union([Schema.String, Schema.Boolean]) },
});

// A type's extent is itself and its subtypes, by instance type.
expectTypeOf<
  Schema.Schema.Type<ReturnType<typeof Agents.instance<typeof Person>>>["type"]
>().toEqualTypeOf<"Person" | "Author" | "SoleTrader">();

// Refinement asks for the fields the subtype adds.
const person = Type.of(Person, { name: "Ada" });
export const refined = Type.refine(person, Author, { pseudonym: "A. A. L." });
// @ts-expect-error `pseudonym` is required by Author.
export const missing = Type.refine(person, Author, {});
