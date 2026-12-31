/**
 * Statements (ADR-0014): the shape typed relator types and property
 * statements share. {@link trait} gives a type a rank, an optional certainty
 * and an optional valid period, and the command that changes the rank;
 * {@link best} picks the statements a reader should take as current.
 * Property statements hold a datatyped {@link Value} under a declared
 * {@link Property}, through {@link generic}, and {@link check} keeps them to
 * their declaration.
 *
 * @since 0.2.0
 */
import * as Edtf from "@thomasfosterau/effect-ext/Edtf";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Correspondence from "./Correspondence.ts";
import * as Decision from "./Decision.ts";
import { PropertyViolation } from "./Errors.ts";
import type * as Ontology from "./Ontology.ts";
import * as OpenStatement from "./OpenStatement.ts";
import * as Relationship from "./Relationship.ts";
import * as Trait from "./Trait.ts";
import type * as Type from "./Type.ts";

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
  const preferred = Array.filter(statements, (statement) => statement.rank === "preferred");
  return Array.isReadonlyArrayNonEmpty(preferred)
    ? preferred
    : Array.filter(statements, (statement) => statement.rank === "normal");
};

/**
 * A statement value naming an entity: an instance id or an IRI. Wikibase's
 * item, property, lexeme, form and sense datatypes all map here. Its range is
 * checked through its property by {@link check}, not as a declared
 * relationship, so encodings derive no inverse for it.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Entity = Schema.TaggedStruct("Entity", { ref: Schema.String });

/**
 * @category models
 * @since 0.2.0
 */
export type Entity = typeof Entity.Type;

/**
 * A plain string value. Wikibase's `string`, `commonsMedia`, `geo-shape` and
 * `tabular-data` map here (the last three as page titles).
 *
 * @category schemas
 * @since 0.2.0
 */
export const Text = Schema.TaggedStruct("Text", { text: Schema.String });

/**
 * @category models
 * @since 0.2.0
 */
export type Text = typeof Text.Type;

/**
 * Text in one language. The language is the code as the source gave it:
 * Wikimedia codes such as `simple` are not all BCP 47 tags.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Monolingual = Schema.TaggedStruct("Monolingual", {
  text: Schema.String,
  language: Schema.String,
});

/**
 * @category models
 * @since 0.2.0
 */
export type Monolingual = typeof Monolingual.Type;

/**
 * A decimal amount with an optional unit (an IRI) and optional bounds.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Quantity = Schema.TaggedStruct("Quantity", {
  amount: Schema.BigDecimalFromString,
  unit: Schema.OptionFromOptionalKey(Schema.String),
  lowerBound: Schema.OptionFromOptionalKey(Schema.BigDecimalFromString),
  upperBound: Schema.OptionFromOptionalKey(Schema.BigDecimalFromString),
});

/**
 * @category models
 * @since 0.2.0
 */
export type Quantity = typeof Quantity.Type;

/**
 * A point or span in time as EDTF, so an uncertain, approximate or partly
 * unspecified date is a value. A Wikibase time converts with
 * `Edtf.fromDated`.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Time = Schema.TaggedStruct("Time", { time: Edtf.Value });

/**
 * @category models
 * @since 0.2.0
 */
export type Time = typeof Time.Type;

/**
 * An identifier in an external database (Wikibase's `external-id`).
 *
 * @category schemas
 * @since 0.2.0
 */
export const ExternalId = Schema.TaggedStruct("ExternalId", { id: Schema.String });

/**
 * @category models
 * @since 0.2.0
 */
export type ExternalId = typeof ExternalId.Type;

/**
 * A URL.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Url = Schema.TaggedStruct("Url", { url: Schema.String });

/**
 * @category models
 * @since 0.2.0
 */
export type Url = typeof Url.Type;

/**
 * A point on a globe, in degrees, with an optional precision in degrees and
 * the globe's IRI (Earth when left out).
 *
 * @category schemas
 * @since 0.2.0
 */
export const GlobeCoordinate = Schema.TaggedStruct("GlobeCoordinate", {
  latitude: Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  longitude: Schema.Finite.check(Schema.isBetween({ minimum: -360, maximum: 360 })),
  precision: Schema.OptionFromOptionalKey(Schema.Finite),
  globe: Schema.OptionFromOptionalKey(Schema.String),
});

/**
 * @category models
 * @since 0.2.0
 */
export type GlobeCoordinate = typeof GlobeCoordinate.Type;

/**
 * A literal of a datatype no other case covers, by lexical form and datatype
 * IRI: an open statement's typed literal, or Wikibase's `math` and
 * `musical-notation`.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Typed = Schema.TaggedStruct("Typed", {
  lexical: Schema.String,
  datatype: Schema.String,
});

/**
 * @category models
 * @since 0.2.0
 */
export type Typed = typeof Typed.Type;

/**
 * The subject has a value for the property, but which is unknown.
 *
 * @category schemas
 * @since 0.2.0
 */
export const SomeValue = Schema.TaggedStruct("SomeValue", {});

/**
 * @category models
 * @since 0.2.0
 */
export type SomeValue = typeof SomeValue.Type;

/**
 * The subject has no value for the property.
 *
 * @category schemas
 * @since 0.2.0
 */
export const NoValue = Schema.TaggedStruct("NoValue", {});

/**
 * @category models
 * @since 0.2.0
 */
export type NoValue = typeof NoValue.Type;

/**
 * A property statement's value, tagged with its datatype. Every
 * `OpenStatement.Term` maps into one ({@link fromTerm}), so an open statement
 * can be promoted.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Value = Schema.Union([
  Entity,
  Text,
  Monolingual,
  Quantity,
  Time,
  ExternalId,
  Url,
  GlobeCoordinate,
  Typed,
  SomeValue,
  NoValue,
]).pipe(Schema.toTaggedUnion("_tag"));

/**
 * @category models
 * @since 0.2.0
 */
export type Value = typeof Value.Type;

/**
 * A property's datatype: the tag of the {@link Value}s it accepts.
 * `SomeValue` and `NoValue` fit every datatype.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Datatype = Schema.Literals([
  "Entity",
  "Text",
  "Monolingual",
  "Quantity",
  "Time",
  "ExternalId",
  "Url",
  "GlobeCoordinate",
  "Typed",
]);

/**
 * @category models
 * @since 0.2.0
 */
export type Datatype = typeof Datatype.Type;

/**
 * The {@link Value} an open statement's term becomes: a reference is an
 * {@link Entity}, a literal with a language {@link Monolingual}, one with a
 * datatype {@link Typed}, and a bare literal {@link Text}.
 *
 * @example
 * ```ts
 * import { OpenStatement, Statement } from "@thomasfosterau/effect-domain"
 * import { deepStrictEqual } from "node:assert"
 *
 * deepStrictEqual(
 *   Statement.fromTerm(OpenStatement.reference("http://www.wikidata.org/entity/Q42")),
 *   Statement.Entity.make({ ref: "http://www.wikidata.org/entity/Q42" }),
 * )
 * ```
 *
 * @category constructors
 * @since 0.2.0
 */
export const fromTerm = (term: OpenStatement.Term): Value =>
  Match.valueTags(term, {
    Reference: ({ iri }): Value => Entity.make({ ref: iri }),
    Literal: ({ lexical, language, datatype }): Value =>
      Option.match(language, {
        onSome: (code) => Monolingual.make({ text: lexical, language: code }),
        onNone: () =>
          Option.match(datatype, {
            onSome: (iri) => Typed.make({ lexical, datatype: iri }),
            onNone: () => Text.make({ text: lexical }),
          }),
      }),
  });

/**
 * A property a property statement may use: its IRI, its datatype, and the
 * type names its subjects (`domain`) and entity values (`range`) must fall
 * within, each including subtypes.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Property = Schema.Struct({
  iri: Schema.String,
  datatype: Datatype,
  domain: Schema.OptionFromOptionalKey(Schema.String),
  range: Schema.OptionFromOptionalKey(Schema.String),
});

/**
 * @category models
 * @since 0.2.0
 */
export type Property = typeof Property.Type;

/**
 * A qualifier of a statement: a property IRI and its value.
 *
 * @category schemas
 * @since 0.2.0
 */
export const Qualifier = Schema.Struct({ property: Schema.String, value: Value });

/**
 * @category models
 * @since 0.2.0
 */
export type Qualifier = typeof Qualifier.Type;

/**
 * The generic property statement, as a trait for the application's own type
 * to include beside {@link trait}: a `subject` (a to-one relationship to
 * `options.subject`), a `property` IRI, a {@link Value} and its
 * `qualifiers` (none when left out). Prefer a typed relator type where a
 * property has a shape of its own (ADR-0014).
 *
 * @example
 * ```ts
 * import { Ontology, Statement, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Entity = Type.make("Entity", { fields: { label: Schema.String } })
 * const PropertyStatement = Type.make("PropertyStatement", {
 *   traits: [Statement.trait, Statement.generic({ subject: "Entity" })],
 * })
 * const ontology = Ontology.make([Entity, PropertyStatement])
 * deepStrictEqual(ontology.relationships(PropertyStatement).map((r) => r.constraint), [
 *   "PropertyStatement.subject",
 * ])
 * ```
 *
 * @category traits
 * @since 0.2.0
 */
export const generic = (options: { readonly subject: string }) =>
  Trait.make("PropertyStatement", {
    fields: {
      subject: Relationship.one(options.subject),
      property: Schema.String,
      value: Value,
      qualifiers: Schema.Array(Qualifier).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
    },
  });

/**
 * What {@link check} needs of a property statement: its property IRI, its
 * subject's instance type, its value and, for an {@link Entity} value, the
 * instance type of the entity it names, which only the backend can load.
 *
 * @category models
 * @since 0.2.0
 */
export interface Checked {
  readonly property: string;
  readonly subjectType: string;
  readonly value: Value;
  readonly valueType?: string;
}

const within = (
  ontology: Pick<Ontology.Ontology<Type.Any>, "get">,
  name: string,
  bound: string,
): boolean => Option.exists(ontology.get(name), (type) => Array.contains(type.ancestors, bound));

/**
 * Check a property statement against its property's declaration: the
 * property is the one it names, its value is of the property's datatype
 * (`SomeValue` and `NoValue` fit any), its subject's type is within the
 * domain, and an entity value's type is within the range. A property some
 * type reifies takes no property statements: they go to that type
 * ({@link typeFor}), so the two can't disagree. Pure, since
 * `decide` cannot load the property or the entity: an adapter runs it at
 * commit and returns the {@link PropertyViolation} as the command's
 * rejection. Qualifiers are not checked.
 *
 * @example
 * ```ts
 * import { Ontology, Statement, Type } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Exit from "effect/Exit"
 * import * as Option from "effect/Option"
 * import { strictEqual } from "node:assert"
 *
 * const Person = Type.make("Person", {})
 * const Place = Type.make("Place", {})
 * const ontology = Ontology.make([Person, Place])
 * const birthPlace = Statement.Property.make({
 *   iri: "http://www.wikidata.org/prop/direct/P19",
 *   datatype: "Entity",
 *   domain: Option.some("Person"),
 *   range: Option.some("Place"),
 * })
 * const exit = Effect.runSyncExit(
 *   Statement.check(ontology, birthPlace, {
 *     property: birthPlace.iri,
 *     subjectType: "Person",
 *     value: Statement.Entity.make({ ref: "p-2" }),
 *     valueType: "Person",
 *   }),
 * )
 * strictEqual(Exit.isFailure(exit), true)
 * ```
 *
 * @category validation
 * @since 0.2.0
 */
export const check = (
  ontology: Pick<Ontology.Ontology<Type.Any>, "get" | "types">,
  property: Property,
  statement: Checked,
): Effect.Effect<void, PropertyViolation> => {
  const fail = (reason: PropertyViolation["reason"], message: string) =>
    Effect.fail(new PropertyViolation({ property: property.iri, reason, message }));
  const { value } = statement;
  const unknownOrNone = Value.isAnyOf(["SomeValue", "NoValue"]);
  if (statement.property !== property.iri) {
    return fail("property", `the statement is of ${statement.property}, not ${property.iri}`);
  }
  const reifier = typeFor(ontology, property.iri);
  if (Option.isSome(reifier)) {
    return fail(
      "reified",
      `${reifier.value.name} reifies ${property.iri}; record it as a ${reifier.value.name}`,
    );
  }
  if (!unknownOrNone(value) && value._tag !== property.datatype) {
    return fail("datatype", `${property.iri} takes ${property.datatype}, not ${value._tag}`);
  }
  if (
    Option.isSome(property.domain) &&
    !within(ontology, statement.subjectType, property.domain.value)
  ) {
    return fail(
      "domain",
      `a ${statement.subjectType} is outside ${property.iri}'s domain ${property.domain.value}`,
    );
  }
  if (Value.guards.Entity(value) && Option.isSome(property.range)) {
    const range = property.range.value;
    return statement.valueType !== undefined && within(ontology, statement.valueType, range)
      ? Effect.void
      : fail(
          "range",
          `${value.ref} (${statement.valueType ?? "of unknown type"}) is outside ${property.iri}'s range ${range}`,
        );
  }
  return Effect.void;
};

/**
 * Declare, on a type, that its instances are statements of the property
 * `iri`: a typed relator such as an employment for Wikidata's "employer".
 * An import routes that property's statements to the type
 * ({@link typeFor}), and {@link check} refuses property statements of it.
 * `Ontology.make` refuses two types that reify one property, and `Type.make`
 * a type that reifies two.
 *
 * @example
 * ```ts
 * import { Ontology, Relationship, Statement, Type } from "@thomasfosterau/effect-domain"
 * import * as Option from "effect/Option"
 * import { strictEqual } from "node:assert"
 *
 * const Person = Type.make("Person", {})
 * const Organisation = Type.make("Organisation", {})
 * const Employment = Type.make("Employment", {
 *   correspondences: [Statement.reifies("http://www.wikidata.org/prop/direct/P108")],
 *   fields: { employee: Relationship.one("Person"), employer: Relationship.one("Organisation") },
 * })
 * const ontology = Ontology.make([Person, Organisation, Employment])
 * const type = Statement.typeFor(ontology, "http://www.wikidata.org/prop/direct/P108")
 * strictEqual(Option.map(type, (t) => t.name).pipe(Option.getOrUndefined), "Employment")
 * ```
 *
 * @category correspondences
 * @since 0.2.0
 */
export const reifies = (iri: string): Correspondence.Correspondence<"reifies"> => ({
  strength: "reifies",
  iri,
});

/**
 * The type in `ontology` that reifies the property `iri` ({@link reifies}),
 * if one does. Only a type's own declaration counts, so its subtypes don't.
 *
 * @category getters
 * @since 0.2.0
 */
export const typeFor = (
  ontology: Pick<Ontology.Ontology<Type.Any>, "types">,
  iri: string,
): Option.Option<Type.Any> =>
  Array.findFirst(ontology.types, (type) =>
    Array.some(
      type.correspondences,
      (correspondence) => correspondence.strength === "reifies" && correspondence.iri === iri,
    ),
  );
