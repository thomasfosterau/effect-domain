/**
 * External identifiers (an ORCID, an ISBN, a Wikidata QID): a trait whose
 * values are versioned with the instance, each unique across instances by
 * scheme and value, which the backend enforces at commit.
 *
 * @since 0.2.0
 */
import * as Edtf from "@thomasfosterau/effect-ext/Edtf";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type { Aggregate, Rooted, Tagged } from "./Aggregate.ts";
import * as Decision from "./Decision.ts";
import { type ConstraintViolated, IdentifierTaken } from "./Errors.ts";
import * as Trait from "./Trait.ts";
import type * as Type from "./Type.ts";

/**
 * One external identifier: the scheme it belongs to (a short name or an
 * IRI, as the application chooses), its value, and optionally the period
 * it was valid for.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Identifier = Schema.Struct({
  scheme: Schema.String,
  value: Schema.String,
  validPeriod: Schema.OptionFromOptionalKey(Edtf.Period),
});

/**
 * @category models
 * @since 0.2.0
 */
export type Identifier = typeof Identifier.Type;

/**
 * Give an instance an identifier. Adding one it already has, by scheme and
 * value, replaces its valid period.
 *
 * @category commands
 * @since 0.2.0
 */
export class AddIdentifier extends Schema.TaggedClass<
  AddIdentifier,
  { readonly brand: unique symbol }
>()("AddIdentifier", Identifier.fields) {}

/**
 * Take an identifier from an instance, by scheme and value.
 *
 * @category commands
 * @since 0.2.0
 */
export class RemoveIdentifier extends Schema.TaggedClass<
  RemoveIdentifier,
  { readonly brand: unique symbol }
>()("RemoveIdentifier", { scheme: Schema.String, value: Schema.String }) {}

/**
 * An instance gained an identifier, or its valid period changed.
 *
 * @category events
 * @since 0.2.0
 */
export class IdentifierAdded extends Schema.TaggedClass<
  IdentifierAdded,
  { readonly brand: unique symbol }
>()("IdentifierAdded", Identifier.fields) {}

/**
 * An instance lost an identifier.
 *
 * @category events
 * @since 0.2.0
 */
export class IdentifierRemoved extends Schema.TaggedClass<
  IdentifierRemoved,
  { readonly brand: unique symbol }
>()("IdentifierRemoved", { scheme: Schema.String, value: Schema.String }) {}

const samePeriod = Option.makeEquivalence<Edtf.Value>(Edtf.Equivalence);

const same =
  (target: { readonly scheme: string; readonly value: string }) => (identifier: Identifier) =>
    identifier.scheme === target.scheme && identifier.value === target.value;

/**
 * The identifiers trait: an `identifiers` field (none when left out) and the
 * commands that change it. Include it in any type; subtypes inherit it.
 * Declare {@link rejectTaken} on the aggregate, and have the backend enforce
 * {@link constraint}, so a taken identifier fails as `IdentifierTaken`.
 *
 * @example
 * ```ts
 * import { Identifiers, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Person = Type.make("Person", { fields: { name: Schema.String }, traits: [Identifiers.trait] })
 * deepStrictEqual(Object.keys(Person.fields), ["identifiers", "name"])
 * ```
 *
 * @category traits
 * @since 0.2.0
 */
export const trait = Trait.make("Identifiers", {
  fields: {
    identifiers: Schema.Array(Identifier).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  },
  events: [IdentifierAdded, IdentifierRemoved],
})
  .handles(AddIdentifier, (instance, command) => {
    const identifier = Identifier.make(command);
    const held = instance.fields.identifiers;
    return Effect.succeed(
      Array.some(
        held,
        (existing) =>
          same(identifier)(existing) && samePeriod(existing.validPeriod, identifier.validPeriod),
      )
        ? Decision.unchanged
        : Decision.accept(
            {
              ...instance,
              fields: {
                identifiers: Array.append(
                  Array.filter(held, (other) => !same(identifier)(other)),
                  identifier,
                ),
              },
            },
            [new IdentifierAdded(identifier)],
          ),
    );
  })
  .handles(RemoveIdentifier, (instance, command) => {
    const held = instance.fields.identifiers;
    return Effect.succeed(
      Array.some(held, same(command))
        ? Decision.accept(
            {
              ...instance,
              fields: { identifiers: Array.filter(held, (other) => !same(command)(other)) },
            },
            [new IdentifierRemoved({ scheme: command.scheme, value: command.value })],
          )
        : Decision.unchanged,
    );
  });

/**
 * The name of the unique constraint on scheme and value that a backend
 * enforces across every instance holding identifiers, and reports when a
 * save breaks it.
 *
 * @category constraints
 * @since 0.2.0
 */
export const constraint = "Identifiers.scheme_value";

/**
 * Turn a violation of {@link constraint} into the typed rejection
 * `IdentifierTaken`, so a command giving an instance an identifier another
 * instance holds fails in `execute`'s error channel and writes nothing.
 *
 * @category constraints
 * @since 0.2.0
 */
export function rejectTaken<
  Root extends Type.Any,
  Members extends Type.Any,
  Id,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Rooted<Root, Members, Id, Event, Command, Rejection>,
): Rooted<Root, Members, Id, Event, Command, Rejection | IdentifierTaken>;
export function rejectTaken<
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
): Aggregate<Name, Id, State, Event, Command, Rejection | IdentifierTaken>;
export function rejectTaken<Result>(aggregate: {
  onConstraint(
    constraint: string,
    reject: (violation: ConstraintViolated) => IdentifierTaken,
  ): Result;
}): Result {
  return aggregate.onConstraint(
    constraint,
    (violation) =>
      new IdentifierTaken({
        aggregate: violation.aggregate,
        id: violation.id,
        detail: violation.detail,
      }),
  );
}

/**
 * Formatter URLs by scheme, with `$1` where the value goes, as Wikidata's
 * P1630 gives them: `{ orcid: "https://orcid.org/$1" }`.
 *
 * @category models
 * @since 0.2.0
 */
export type Formatters = Record.ReadonlyRecord<string, string>;

/**
 * The IRI an identifier names, when its scheme has a formatter. Encodings
 * emit it as `owl:sameAs` of the instance.
 *
 * @example
 * ```ts
 * import { Identifiers } from "@thomasfosterau/effect-domain"
 * import * as Option from "effect/Option"
 * import { deepStrictEqual } from "node:assert"
 *
 * const orcid = Identifiers.Identifier.make({
 *   scheme: "orcid",
 *   value: "0000-0002-1825-0097",
 *   validPeriod: Option.none(),
 * })
 * deepStrictEqual(
 *   Identifiers.iri(orcid, { orcid: "https://orcid.org/$1" }),
 *   Option.some("https://orcid.org/0000-0002-1825-0097"),
 * )
 * ```
 *
 * @category getters
 * @since 0.2.0
 */
export const iri = (identifier: Identifier, formatters: Formatters): Option.Option<string> =>
  Option.map(Record.get(formatters, identifier.scheme), (formatter) =>
    formatter.replaceAll("$1", encodeURIComponent(identifier.value)),
  );
