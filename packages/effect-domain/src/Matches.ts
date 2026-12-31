/**
 * Instance matches: links from an instance to the same or a related thing in
 * another dataset, by IRI, with a SKOS mapping strength. Unlike a
 * `Correspondence`, which links a type or field, a match links one instance.
 *
 * @since 0.2.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Decision from "./Decision.ts";
import * as Statement from "./Statement.ts";
import * as Trait from "./Trait.ts";

/**
 * How closely the external thing matches: the SKOS mapping relations, which
 * are the values of Wikidata's mapping relation type (P4390).
 *
 * @category schemas
 * @since 0.2.0
 */
export const Strength = Schema.Literals(["exact", "close", "broad", "narrow", "related"]);

/**
 * @category models
 * @since 0.2.0
 */
export type Strength = typeof Strength.Type;

/**
 * One match: the external IRI, its strength and, optionally, how sure it is.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Match = Schema.Struct({
  iri: Schema.String,
  strength: Strength,
  certainty: Schema.OptionFromOptionalKey(Statement.Certainty),
});

/**
 * @category models
 * @since 0.2.0
 */
export type Match = typeof Match.Type;

/**
 * Match an instance to an IRI, replacing any match it has to that IRI.
 *
 * @category commands
 * @since 0.2.0
 */
export class AddMatch extends Schema.TaggedClass<AddMatch, { readonly brand: unique symbol }>()(
  "AddMatch",
  Match.fields,
) {}

/**
 * Remove an instance's match to an IRI.
 *
 * @category commands
 * @since 0.2.0
 */
export class RemoveMatch extends Schema.TaggedClass<
  RemoveMatch,
  { readonly brand: unique symbol }
>()("RemoveMatch", { iri: Schema.String }) {}

/**
 * An instance was matched to an IRI, or its match changed.
 *
 * @category events
 * @since 0.2.0
 */
export class MatchAdded extends Schema.TaggedClass<MatchAdded, { readonly brand: unique symbol }>()(
  "MatchAdded",
  Match.fields,
) {}

/**
 * An instance's match to an IRI was removed.
 *
 * @category events
 * @since 0.2.0
 */
export class MatchRemoved extends Schema.TaggedClass<
  MatchRemoved,
  { readonly brand: unique symbol }
>()("MatchRemoved", { iri: Schema.String }) {}

const sameCertainty = Option.makeEquivalence<Statement.Certainty>((left, right) => left === right);

/**
 * The matches trait: a `matches` field (none when left out), at most one
 * match per IRI, and the commands that change it. Include it in any type;
 * subtypes inherit it.
 *
 * @example
 * ```ts
 * import { Matches, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Place = Type.make("Place", { fields: { name: Schema.String }, traits: [Matches.trait] })
 * deepStrictEqual(Object.keys(Place.fields), ["matches", "name"])
 * ```
 *
 * @category traits
 * @since 0.2.0
 */
export const trait = Trait.make("Matches", {
  fields: {
    matches: Schema.Array(Match).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  },
  events: [MatchAdded, MatchRemoved],
})
  .handles(AddMatch, (instance, command) => {
    const match = Match.make(command);
    const held = instance.fields.matches;
    const unchanged = Array.some(
      held,
      (existing) =>
        existing.iri === match.iri &&
        existing.strength === match.strength &&
        sameCertainty(existing.certainty, match.certainty),
    );
    return Effect.succeed(
      unchanged
        ? Decision.unchanged
        : Decision.accept(
            {
              ...instance,
              fields: {
                matches: Array.append(
                  Array.filter(held, (other) => other.iri !== match.iri),
                  match,
                ),
              },
            },
            [new MatchAdded(match)],
          ),
    );
  })
  .handles(RemoveMatch, (instance, { iri }) => {
    const held = instance.fields.matches;
    return Effect.succeed(
      Array.some(held, (match) => match.iri === iri)
        ? Decision.accept(
            { ...instance, fields: { matches: Array.filter(held, (match) => match.iri !== iri) } },
            [new MatchRemoved({ iri })],
          )
        : Decision.unchanged,
    );
  });

/**
 * The IRIs an instance matches exactly, which encodings emit as
 * `skos:exactMatch` (and may emit as `owl:sameAs`).
 *
 * @example
 * ```ts
 * import { Matches } from "@thomasfosterau/effect-domain"
 * import * as Option from "effect/Option"
 * import { deepStrictEqual } from "node:assert"
 *
 * const matches = [
 *   Matches.Match.make({ iri: "http://www.wikidata.org/entity/Q90", strength: "exact", certainty: Option.none() }),
 *   Matches.Match.make({ iri: "http://www.wikidata.org/entity/Q142", strength: "broad", certainty: Option.none() }),
 * ]
 * deepStrictEqual(Matches.exact(matches), ["http://www.wikidata.org/entity/Q90"])
 * ```
 *
 * @category getters
 * @since 0.2.0
 */
export const exact = (matches: ReadonlyArray<Match>): ReadonlyArray<string> =>
  Array.map(
    Array.filter(matches, (match) => match.strength === "exact"),
    (match) => match.iri,
  );
