/**
 * Relationships: declared fields that hold the ids of other instances. A
 * relationship names its range type, ranging over that type's extent, a
 * cardinality and an optional inverse. Its subject owns it: it is stored and
 * versioned with the subject and inherited like any field, and its inverse is
 * never stored.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Aggregate, Rooted, Tagged } from "./Aggregate.ts";
import { RelationshipOutOfRange } from "./Errors.ts";
import type * as Ontology from "./Ontology.ts";
import type * as Type from "./Type.ts";

/**
 * How many targets a relationship holds: one id, or an array of them.
 *
 * @category models
 * @since 0.1.0
 */
export type Cardinality = "one" | "many";

/** The annotation key a relationship's declaration is stored under. */
const annotationKey = "effect-domain/Relationship";

/**
 * What a relationship field declares, as an encoding reads it from the
 * field's schema with {@link declarationOf}.
 *
 * @category models
 * @since 0.1.0
 */
export class Declaration {
  /** The name of the range type; targets may have any type in its extent. */
  readonly range: string;
  readonly cardinality: Cardinality;
  /** The name the relationship goes by when read from a target back to its subject. */
  readonly inverse: Option.Option<string>;
  /** The schema of one target id. */
  readonly id: Schema.Codec<unknown, string>;
  constructor(
    range: string,
    cardinality: Cardinality,
    inverse: Option.Option<string>,
    id: Schema.Codec<unknown, string>,
  ) {
    this.range = range;
    this.cardinality = cardinality;
    this.inverse = inverse;
    this.id = id;
  }
}

/**
 * How {@link one} and {@link many} declare a relationship.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options<S extends Schema.Codec<unknown, string>> {
  /** Names the inverse: the relationship read from a target back to its subjects. */
  readonly inverse?: string;
  /** The schema of one target id; `Schema.String` by default. */
  readonly id?: S;
}

const declare = <S extends Schema.Top>(schema: S, declaration: Declaration): S["Rebuild"] =>
  schema.annotate({ [annotationKey]: declaration });

/**
 * A to-one relationship, as a field of its subject holding one target id.
 * Declare it among a type's `fields`; wrap it in `Schema.optionalKey` for an
 * instance that may have no target. The range is named rather than passed, so
 * a type may relate to itself or to a type declared after it;
 * `Ontology.make` checks that the range exists.
 *
 * @example
 * ```ts
 * import { Ontology, Relationship, Type } from "@thomasfosterau/effect-domain"
 * import * as Option from "effect/Option"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Agent = Type.make("Agent", { fields: { name: Schema.String } })
 * const Work = Type.make("Work", {
 *   fields: { title: Schema.String, creator: Relationship.one("Agent", { inverse: "works" }) },
 * })
 *
 * const ontology = Ontology.make([Agent, Work])
 * const [creator] = ontology.relationships(Work)
 * deepStrictEqual(creator?.range.name, "Agent")
 * deepStrictEqual(creator?.inverse, Option.some("works"))
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export function one<S extends Schema.Codec<unknown, string> = typeof Schema.String>(
  range: string,
  options?: Options<S>,
): S["Rebuild"];
export function one(range: string, options: Options<Schema.Codec<unknown, string>> = {}) {
  const id = options.id ?? Schema.String;
  return declare(id, new Declaration(range, "one", Option.fromUndefinedOr(options.inverse), id));
}

/**
 * A to-one relationship whose target may be missing, as a field of its subject
 * holding an `Option` of one target id, `null` on the wire.
 *
 * @example
 * ```ts
 * import { Ontology, Relationship, Type } from "@thomasfosterau/effect-domain"
 * import * as Option from "effect/Option"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Event = Type.make("Event")
 * const Period = Type.make("Period", { fields: { beginsWith: Relationship.optional("Event") } })
 *
 * const ontology = Ontology.make([Event, Period])
 * const unknown = Type.of(Period, { beginsWith: Option.none() })
 * deepStrictEqual(ontology.targets(unknown)[0]?.ids, [])
 * ```
 *
 * @category constructors
 * @since 0.3.0
 */
export function optional<S extends Schema.Codec<unknown, string> = typeof Schema.String>(
  range: string,
  options?: Options<S>,
): Schema.OptionFromNullOr<S>;
export function optional(range: string, options: Options<Schema.Codec<unknown, string>> = {}) {
  const id = options.id ?? Schema.String;
  return declare(
    Schema.OptionFromNullOr(id),
    new Declaration(range, "one", Option.fromUndefinedOr(options.inverse), id),
  );
}

/**
 * A to-many relationship, as a field of its subject holding an array of
 * target ids.
 *
 * @example
 * ```ts
 * import { Relationship, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Person = Type.make("Person", {
 *   fields: { name: Schema.String, knows: Relationship.many("Person") },
 * })
 *
 * const ada = Type.of(Person, { name: "Ada", knows: ["charles"] })
 * deepStrictEqual(ada.fields.knows, ["charles"])
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export function many<S extends Schema.Codec<unknown, string> = typeof Schema.String>(
  range: string,
  options?: Options<S>,
): Schema.$Array<S>;
export function many(range: string, options: Options<Schema.Codec<unknown, string>> = {}) {
  const id = options.id ?? Schema.String;
  return declare(
    Schema.Array(id),
    new Declaration(range, "many", Option.fromUndefinedOr(options.inverse), id),
  );
}

/**
 * The relationship a field's schema declares, or `none` for a plain field.
 *
 * @category getters
 * @since 0.1.0
 */
export const declarationOf = (schema: Schema.Constraint): Option.Option<Declaration> => {
  const declared = Schema.resolveAnnotations(schema)?.[annotationKey];
  return declared instanceof Declaration ? Option.some(declared) : Option.none();
};

/**
 * A relationship as the ontology resolves it for one type.
 *
 * @category models
 * @since 0.1.0
 */
export interface Relationship {
  /** The field on the subject that holds the target ids. */
  readonly name: string;
  /** The type that first declares the relationship; its extent may be the subject. */
  readonly domain: Type.Any;
  /** The type whose extent the targets must belong to, as narrowed for this type. */
  readonly range: Type.Any;
  readonly cardinality: Cardinality;
  readonly inverse: Option.Option<string>;
  /** The schema of one target id. */
  readonly id: Schema.Codec<unknown, string>;
  /**
   * The constraint a backend reports when a target is missing or outside the
   * range: `<domain>.<name>`, the same for every type that inherits it.
   */
  readonly constraint: string;
}

/**
 * A relationship read from its targets back to its subjects: what an encoding
 * derives as a related endpoint, an inverse property or a reverse edge.
 *
 * @category models
 * @since 0.1.0
 */
export interface Inverse {
  readonly name: string;
  readonly of: Relationship;
}

/**
 * The ids one relationship of an instance holds, encoded.
 *
 * @category models
 * @since 0.1.0
 */
export interface Targets {
  readonly relationship: Relationship;
  readonly ids: ReadonlyArray<string>;
}

/**
 * The constraint name for a relationship first declared on `domain` as
 * `field`.
 *
 * @category getters
 * @since 0.1.0
 */
export const constraintName = (domain: string, field: string): string => `${domain}.${field}`;

/**
 * Turn each relationship constraint of an aggregate's types into the typed
 * rejection `RelationshipOutOfRange`, so a command that names a missing
 * target, or one outside the range's extent, fails in `send`'s error
 * channel and writes nothing (`REL-001`). `type` is the type the aggregate's
 * state ranges over; every relationship of every type in its extent is
 * covered. A rooted aggregate stays rooted: the result keeps its `root`,
 * `members` and `on`.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision, Ontology, Relationship, Type } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Agent = Type.make("Agent", { fields: { name: Schema.String } })
 * const Work = Type.make("Work", { fields: { creator: Relationship.one("Agent") } })
 * const ontology = Ontology.make([Agent, Work])
 *
 * class Created extends Schema.TaggedClass<Created>()("Created", {}) {}
 * class Create extends Schema.TaggedClass<Create>()("Create", { creator: Schema.String }) {}
 *
 * const Works = Relationship.rejectOutOfRange(ontology, Work)(
 *   Aggregate.make("Work", { id: Schema.String, state: ontology.instance(Work), events: [Created] })
 *     .creates(Create, ({ creator }) =>
 *       Effect.succeed(Decision.accept(Type.of(Work, { creator }), [new Created()])),
 *     ),
 * )
 * deepStrictEqual(Object.keys(Works.constraints), ["Work.creator"])
 * ```
 *
 * @category constraints
 * @since 0.1.0
 */
export const rejectOutOfRange = <Types extends Type.Any>(
  ontology: Ontology.Ontology<Types>,
  type: Types,
) => {
  function reject<
    Root extends Type.Any,
    Members extends Type.Any,
    Id,
    Event extends Tagged,
    Command extends Tagged,
    Rejection,
  >(
    aggregate: Rooted<Root, Members, Id, Event, Command, Rejection>,
  ): Rooted<Root, Members, Id, Event, Command, Rejection | RelationshipOutOfRange>;
  function reject<
    Name extends string,
    Id,
    State,
    Event extends Tagged,
    Command extends Tagged,
    Rejection,
  >(
    aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  ): Aggregate<Name, Id, State, Event, Command, Rejection | RelationshipOutOfRange>;
  function reject<
    Name extends string,
    Id,
    State,
    Event extends Tagged,
    Command extends Tagged,
    Rejection,
  >(
    aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  ): Aggregate<Name, Id, State, Event, Command, Rejection | RelationshipOutOfRange> {
    const relationships = Array.dedupeWith(
      Array.flatMap(ontology.extent(type), (member) => ontology.relationships(member)),
      (left: Relationship, right: Relationship) => left.constraint === right.constraint,
    );
    const start: Aggregate<Name, Id, State, Event, Command, Rejection | RelationshipOutOfRange> =
      aggregate;
    /** The range `state`'s own type gives the relationship, which a subtype may narrow. */
    const rangeFor = (relationship: Relationship, state: State): string =>
      Option.getOrElse(
        Option.flatMap(
          Predicate.hasProperty(state, "type") && Predicate.isString(state.type)
            ? ontology.get(state.type)
            : Option.none(),
          (own) =>
            Option.map(
              Array.findFirst(
                ontology.relationships(own),
                (narrowed) => narrowed.constraint === relationship.constraint,
              ),
              (narrowed) => narrowed.range.name,
            ),
        ),
        () => relationship.range.name,
      );
    return Array.reduce(relationships, start, (declared, relationship) =>
      declared.onConstraint(
        relationship.constraint,
        (violation, { state }) =>
          new RelationshipOutOfRange({
            aggregate: violation.aggregate,
            id: violation.id,
            relationship: relationship.constraint,
            range: rangeFor(relationship, state),
            detail: violation.detail,
          }),
      ),
    );
  }
  return reject;
};
