/**
 * Statements (ADR-0014): the shape typed relator types and property
 * statements share. {@link trait} gives a type a rank, an optional certainty
 * and an optional valid period, and the command that changes the rank;
 * {@link best} picks the statements a reader should take as current.
 *
 * @since 0.2.0
 */
import * as Edtf from "@thomasfosterau/effect-ext/Edtf";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Correspondence from "./Correspondence.ts";
import * as Decision from "./Decision.ts";
import * as Trait from "./Trait.ts";

/**
 * A statement's rank, as in Wikidata: `preferred` marks the current or best
 * value, `deprecated` one known to be wrong or superseded. Rank is not a
 * review state.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Rank = Schema.Literals(["preferred", "normal", "deprecated"]);

/**
 * @category models
 * @since 0.2.0
 */
export type Rank = typeof Rank.Type;

/**
 * An editorial judgement of how sure the statement is. It is neither a rank
 * nor a model's extraction confidence.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Certainty = Schema.Literals(["asserted", "probable", "possible", "disputed"]);

/**
 * @category models
 * @since 0.2.0
 */
export type Certainty = typeof Certainty.Type;

/**
 * Change a statement's rank. Included types handle it through {@link trait}.
 *
 * @category commands
 * @since 0.2.0
 */
export class SetRank extends Schema.TaggedClass<SetRank, { readonly brand: unique symbol }>()(
  "SetRank",
  { rank: Rank },
) {}

/**
 * A statement's rank changed. List it in the aggregate's `events`.
 *
 * @category events
 * @since 0.2.0
 */
export class RankChanged extends Schema.TaggedClass<
  RankChanged,
  { readonly brand: unique symbol }
>()("RankChanged", { from: Rank, to: Rank }) {}

/**
 * The fields {@link trait} adds. `rank` decodes to `normal` when a stored row
 * or an incoming payload leaves it out, so a new statement starts normal.
 *
 * @category fields
 * @since 0.2.0
 */
export const fields = {
  rank: Rank.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("normal" as const)),
    Correspondence.annotate(Correspondence.equivalent("http://wikiba.se/ontology#rank")),
  ),
  certainty: Schema.OptionFromOptionalKey(Certainty),
  validPeriod: Schema.OptionFromOptionalKey(Edtf.Period),
};

/**
 * The statement trait: include it in an application's `Statement` type (or
 * any typed relator type) to give its instances a rank, a certainty and a
 * valid period, and to handle {@link SetRank}. Subtypes inherit it.
 *
 * @example
 * ```ts
 * import { Statement, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Claim = Type.make("Claim", { fields: { text: Schema.String }, traits: [Statement.trait] })
 * deepStrictEqual(Object.keys(Claim.fields), ["rank", "certainty", "validPeriod", "text"])
 * ```
 *
 * @category traits
 * @since 0.2.0
 */
export const trait = Trait.make("Statement", { fields, events: [RankChanged] }).handles(
  SetRank,
  (instance, { rank }) =>
    Effect.succeed(
      instance.fields.rank === rank
        ? Decision.unchanged
        : Decision.accept({ ...instance, fields: { ...instance.fields, rank } }, [
            new RankChanged({ from: instance.fields.rank, to: rank }),
          ]),
    ),
);

/**
 * The statements a reader should take as current (Wikidata's truthy rule):
 * every preferred statement if there is one, else every normal one, and
 * never a deprecated one. Ties are all kept, in their given order.
 *
 * @example
 * ```ts
 * import { Statement } from "@thomasfosterau/effect-domain"
 * import { deepStrictEqual } from "node:assert"
 *
 * const best = Statement.best([
 *   { value: "Bombay", rank: "deprecated" as const },
 *   { value: "Mumbai", rank: "normal" as const },
 * ])
 * deepStrictEqual(best, [{ value: "Mumbai", rank: "normal" }])
 * ```
 *
 * @category getters
 * @since 0.2.0
 */
export const best = <A extends { readonly rank: Rank }>(
  statements: ReadonlyArray<A>,
): ReadonlyArray<A> => {
  const preferred = Arr.filter(statements, (statement) => statement.rank === "preferred");
  return Arr.isReadonlyArrayNonEmpty(preferred)
    ? preferred
    : Arr.filter(statements, (statement) => statement.rank === "normal");
};
