/**
 * Types: the classes of an application's ontology. A type declares fields
 * and names its supertypes, so types form a directed acyclic graph; it
 * inherits every supertype's fields, and every type is instantiable. An
 * instance has exactly one instance type, which refinement moves only
 * downward.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Correspondence from "./Correspondence.ts";
import { DeclarationError, InvalidRefinement } from "./Errors.ts";
import * as FieldRole from "./FieldRole.ts";
import * as Locale from "./Locale.ts";
import * as OpenStatement from "./OpenStatement.ts";
import type * as Trait from "./Trait.ts";

/**
 * The schema of one instance of a type: its instance type's name, its
 * declared fields and its open statements.
 *
 * @category models
 * @since 0.1.0
 */
export type InstanceSchema<
  Name extends string,
  Fields extends Schema.Struct.Fields,
> = Schema.Struct<{
  readonly type: Schema.Literal<Name>;
  readonly fields: Schema.Struct<Fields>;
  readonly statements: typeof OpenStatement.Statements;
  readonly localisation: Schema.optionalKey<Schema.Codec<Locale.Localisation, unknown>>;
}>;

/**
 * A type of the ontology. Build one with {@link make}.
 *
 * @category models
 * @since 0.1.0
 */
export interface Type<
  Name extends string,
  Fields extends Schema.Struct.Fields,
  Ancestors extends string = Name,
  Traits extends Trait.Any = never,
> {
  readonly name: Name;
  /** The types this one specialises, as declared. */
  readonly supertypes: ReadonlyArray<Any>;
  /**
   * The fields this type declares itself, including the ones it narrows and
   * those of the traits it includes.
   */
  readonly declared: Schema.Struct.Fields;
  /** Every field an instance of this type has: its own, its traits' and its supertypes'. */
  readonly fields: Fields;
  /** The traits this type includes, its own and its supertypes', nearest first. */
  readonly traits: ReadonlyArray<Traits>;
  /** This type's name and those of all its supertypes, transitively. */
  readonly ancestors: ReadonlyArray<Ancestors>;
  /** This type's own correspondences to published classes, as declared. */
  readonly correspondences: ReadonlyArray<Correspondence.Correspondence>;
  /** The declared fields of an instance of this type. */
  readonly schema: Schema.Struct<Fields>;
  /** An instance whose instance type is this type. */
  readonly instance: InstanceSchema<Name, Fields>;
}

/**
 * Any type.
 *
 * @category models
 * @since 0.1.0
 */
export interface Any {
  readonly name: string;
  readonly supertypes: ReadonlyArray<Any>;
  readonly declared: Schema.Struct.Fields;
  readonly fields: Schema.Struct.Fields;
  readonly traits: ReadonlyArray<Trait.Any>;
  readonly ancestors: ReadonlyArray<string>;
  readonly correspondences: ReadonlyArray<Correspondence.Correspondence>;
  readonly schema: Schema.Struct<Schema.Struct.Fields>;
  readonly instance: Schema.Top;
}

/**
 * An instance whose instance type is `T`; distributes over a union of types.
 *
 * @category models
 * @since 0.1.0
 */
export type Instance<T extends Any> = T extends Any
  ? {
      readonly type: T["name"];
      readonly fields: Schema.Struct.Type<T["fields"]>;
      readonly statements: OpenStatement.Statements;
      /** Its locales, once one is written (`Locale`). Experimental. */
      readonly localisation?: Locale.Localisation;
    }
  : never;

/**
 * The encoded form of {@link Instance}, as a repository stores it.
 *
 * @category models
 * @since 0.1.0
 */
export type InstanceEncoded<T extends Any> = T extends Any
  ? {
      readonly type: T["name"];
      readonly fields: Schema.Struct.Encoded<T["fields"]>;
      readonly statements: typeof OpenStatement.Statements.Encoded;
      readonly localisation?: unknown;
    }
  : never;

/**
 * The values of every field `T` declares or inherits.
 *
 * @category type-level
 * @since 0.1.0
 */
export type FieldsOf<T extends Any> = Schema.Struct.Type<T["fields"]>;

type UnionToIntersection<U> = (U extends unknown ? (u: U) => void : never) extends (
  i: infer I,
) => void
  ? I
  : never;

/**
 * The fields a type inherits from `Supertypes`.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Inherited<Supertypes extends ReadonlyArray<Any>> = UnionToIntersection<
  Supertypes[number]["fields"]
>;

/**
 * The fields the traits `Traits` add to a type that includes them.
 *
 * @category type-level
 * @since 0.1.0
 */
export type TraitFields<Traits extends Trait.Any> = UnionToIntersection<Traits["fields"]>;

/**
 * The fields of a type that inherits `Inh` and declares `Own`, its own
 * replacing the inherited.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Merge<Inh, Own extends Schema.Struct.Fields> = {
  readonly [K in keyof Inh | OwnKeys<Own>]: K extends OwnKeys<Own> & keyof Own
    ? Own[K]
    : K extends keyof Inh
      ? Inh[K] & Schema.Top
      : never;
};

/** The keys of `Own`, or none when no fields were given and `Own` is the bare constraint. */
type OwnKeys<Own> = string extends keyof Own ? never : keyof Own;

/** The keys of `Own` whose schema does not narrow the inherited field of the same name. */
type Widened<Own extends Schema.Struct.Fields, Inh> = {
  [K in OwnKeys<Own> & keyof Inh]: Inh[K] extends Schema.Top
    ? Own[K]["Type"] extends Inh[K]["Type"]
      ? never
      : K
    : never;
}[OwnKeys<Own> & keyof Inh];

/** An options bag that fails to type-check when an own field widens an inherited one. */
type NarrowingCheck<Own extends Schema.Struct.Fields, Inh> = [Widened<Own, Inh>] extends [never]
  ? unknown
  : { readonly "~narrowing": `field ${Widened<Own, Inh> & string} must narrow its supertype's` };

/**
 * Throws `DeclarationError` for a malformed IRI, one IRI named twice on one
 * term (`TYPE-003`), a field that reifies, or a type that reifies twice.
 */
const checkCorrespondences = (
  type: string,
  term: string,
  correspondences: ReadonlyArray<Correspondence.Correspondence>,
  kind: "class" | "property",
): void => {
  const reified = Array.filter(
    correspondences,
    (correspondence) => correspondence.strength === "reifies",
  );
  if (Array.isReadonlyArrayNonEmpty(reified) && (kind === "property" || reified.length > 1)) {
    throw new DeclarationError({
      type,
      message:
        kind === "property"
          ? `${term} is a field; only a type reifies a property`
          : `${term} reifies more than one property`,
    });
  }
  const malformed = Array.findFirst(correspondences, ({ iri }) => !Correspondence.isIri(iri));
  if (Option.isSome(malformed)) {
    throw new DeclarationError({
      type,
      message: `${term} corresponds to "${malformed.value.iri}", which is not an absolute IRI`,
    });
  }
  const twice = Array.findFirst(
    correspondences,
    (correspondence) =>
      Array.filter(correspondences, (other) => other.iri === correspondence.iri).length > 1,
  );
  if (Option.isSome(twice)) {
    throw new DeclarationError({
      type,
      message: `${term} corresponds to ${twice.value.iri} more than once; give it one strength`,
    });
  }
};

/**
 * Throws `DeclarationError` when two of `traits`, or one of them and `own`,
 * declare the same field name.
 */
const checkTraits = (
  type: string,
  own: Schema.Struct.Fields,
  traits: ReadonlyArray<Trait.Any>,
): void => {
  const offered = Array.flatMap(Array.dedupe(traits), (trait) =>
    Array.map(Record.keys(trait.fields), (field) => ({ field, from: trait.name })),
  );
  const clash = Array.findFirst(offered, (first) =>
    Record.has(own, first.field)
      ? Option.some(`${type} declares ${first.field}, which its trait ${first.from} also declares`)
      : Option.map(
          Array.findFirst(
            offered,
            (other) => other.field === first.field && other.from !== first.from,
          ),
          (other) =>
            `${type} gets ${first.field} from the traits ${first.from} and ${other.from}; rename one`,
        ),
  );
  if (Option.isSome(clash)) {
    throw new DeclarationError({ type, message: clash.value });
  }
};

/**
 * Declare a type with its own `fields` and its `supertypes`. It inherits
 * every supertype's fields; a field it declares again must narrow the
 * inherited one (a compile error otherwise), and replaces it. Throws
 * `DeclarationError` when a supertype already descends from a type of this
 * name (a cycle), or when two supertypes declare one field with different
 * schemas and this type does not declare it itself (`TYPE-002`), or when a
 * field it declares again drops a field role the inherited one carries
 * (`FIELD-004`).
 *
 * `traits` add their fields as if the type declared them, and their commands
 * to the aggregate the type belongs to (ADR-0011); subtypes inherit them.
 * Throws `DeclarationError` when two traits, or a trait and the type's own
 * `fields`, declare one field name, or when a trait's field clashes with an
 * inherited field of a different schema.
 *
 * `correspondences` link the type to published classes (`Correspondence`);
 * its fields carry theirs as annotations (`Correspondence.annotate`). A
 * malformed IRI, or one IRI named twice on the type or on one field, also
 * throws `DeclarationError` (`TYPE-003`).
 *
 * @example
 * ```ts
 * import { Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Agent = Type.make("Agent", { fields: { name: Schema.String } })
 * const Person = Type.make("Person", {
 *   supertypes: [Agent],
 *   fields: { birthDate: Schema.optionalKey(Schema.String) },
 * })
 *
 * deepStrictEqual(Object.keys(Person.fields), ["name", "birthDate"])
 * deepStrictEqual(Person.ancestors, ["Person", "Agent"])
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export function make<
  const Name extends string,
  const Own extends Schema.Struct.Fields,
  const Supertypes extends ReadonlyArray<Any> = readonly [],
  const Traits extends ReadonlyArray<Trait.Any> = readonly [],
>(
  name: Name,
  options?: {
    readonly supertypes?: Supertypes;
    readonly fields?: Own;
    readonly traits?: Traits;
    readonly correspondences?: ReadonlyArray<Correspondence.Correspondence>;
  } & NarrowingCheck<Own, Inherited<Supertypes>>,
): Type<
  Name,
  Merge<Inherited<Supertypes> & TraitFields<Traits[number]>, Own>,
  Name | Supertypes[number]["ancestors"][number],
  Traits[number] | Supertypes[number]["traits"][number]
>;
export function make(
  name: string,
  options: {
    readonly supertypes?: ReadonlyArray<Any>;
    readonly fields?: Schema.Struct.Fields;
    readonly traits?: ReadonlyArray<Trait.Any>;
    readonly correspondences?: ReadonlyArray<Correspondence.Correspondence>;
  } = {},
): Any {
  const supertypes = options.supertypes ?? [];
  const own = options.fields ?? {};
  const included = options.traits ?? [];
  checkTraits(name, own, included);
  const declared: Schema.Struct.Fields = {
    ...Record.fromEntries(Array.flatMap(included, (trait) => Record.toEntries(trait.fields))),
    ...own,
  };
  const correspondences = options.correspondences ?? [];
  checkCorrespondences(name, name, correspondences, "class");
  Array.forEach(Record.toEntries(declared), ([field, schema]) =>
    checkCorrespondences(name, `${name}.${field}`, Correspondence.ofField(schema), "property"),
  );
  const cycle = Array.findFirst(supertypes, (supertype) =>
    Array.contains(supertype.ancestors, name),
  );
  if (Option.isSome(cycle)) {
    throw new DeclarationError({
      type: name,
      message: `${name} cannot specialise ${cycle.value.name}, which already descends from ${name}`,
    });
  }
  const offered = Array.flatMap(supertypes, (supertype) =>
    Array.map(Record.toEntries(supertype.fields), ([field, schema]) => ({
      field,
      schema,
      from: supertype.name,
    })),
  );
  const conflict = Array.findFirst(offered, (first) =>
    Record.has(declared, first.field)
      ? Option.none()
      : Option.map(
          Array.findFirst(
            offered,
            (other) => other.field === first.field && other.schema !== first.schema,
          ),
          (other) => [first, other] as const,
        ),
  );
  if (Option.isSome(conflict)) {
    const [first, other] = conflict.value;
    throw new DeclarationError({
      type: name,
      message: `${name} inherits ${first.field} from ${first.from} and ${other.from} with different schemas; declare it on ${name} to resolve`,
    });
  }
  const inherited = Record.fromEntries(
    Array.map(
      Array.dedupeWith(offered, (left, right) => left.field === right.field),
      ({ field, schema }) => [field, schema] as const,
    ),
  );
  const replaced = Array.findFirst(included, (trait) =>
    Array.findFirst(Record.toEntries(trait.fields), ([field, schema]) =>
      Option.exists(Record.get(inherited, field), (from) => from !== schema),
    ).pipe(Option.map(([field]) => [trait.name, field] as const)),
  );
  if (Option.isSome(replaced)) {
    const [trait, field] = replaced.value;
    throw new DeclarationError({
      type: name,
      message: `${name}'s trait ${trait} declares ${String(field)}, which ${name} inherits with a different schema`,
    });
  }
  const dropped = Array.findFirst(Record.toEntries(declared), ([field, schema]) =>
    Option.flatMap(Record.get(inherited, field), (from) =>
      Array.findFirst(FieldRole.rolesOf(from), (role) => !FieldRole.has(schema, role)),
    ).pipe(Option.map((role) => [field, role] as const)),
  );
  if (Option.isSome(dropped)) {
    const [field, role] = dropped.value;
    throw new DeclarationError({
      type: name,
      message: `${name} redeclares ${field} without the ${role} role it inherits`,
    });
  }
  const fields: Schema.Struct.Fields = { ...inherited, ...declared };
  const schema = Schema.Struct(fields);
  return {
    name,
    supertypes,
    declared,
    fields,
    traits: Array.dedupe([
      ...included,
      ...Array.flatMap(supertypes, (supertype) => supertype.traits),
    ]),
    ancestors: Array.dedupe([
      name,
      ...Array.flatMap(supertypes, (supertype) => supertype.ancestors),
    ]),
    correspondences,
    schema,
    instance: Schema.Struct({
      type: Schema.Literal(name),
      fields: schema,
      statements: OpenStatement.Statements,
      localisation: Schema.optionalKey(
        Locale.schemaFor(Record.filter(fields, (field) => FieldRole.has(field, "translatable"))),
      ),
    }),
  };
}

/**
 * Whether `sub` is `sup` or one of its subtypes, so that `sub`'s instances
 * belong to `sup`'s extent.
 *
 * @category predicates
 * @since 0.1.0
 */
export const isSubtypeOf = (sub: Any, sup: Any): boolean => Array.contains(sub.ancestors, sup.name);

/**
 * An instance of `type` with `fields` and, optionally, open statements. The
 * fields are taken as already valid, as a handler's own values are.
 *
 * @category constructors
 * @since 0.1.0
 */
export function of<T extends Any>(
  type: T,
  fields: FieldsOf<T>,
  statements?: OpenStatement.Statements,
): Instance<T>;
export function of(
  type: Any,
  fields: FieldsOf<Any>,
  statements: OpenStatement.Statements = OpenStatement.empty,
): Instance<Any> {
  return { type: type.name, fields, statements };
}

/**
 * Refine `instance` to `to`, a strict subtype of its instance type, adding
 * the fields `to` declares beyond it (and replacing any it narrows). Its open
 * statements are kept; the caller keeps its id and history by deciding the
 * refinement as a command on the instance's aggregate. Fails
 * `InvalidRefinement` for a move up, sideways or to the same type, or when
 * the result is not a valid instance of `to` (`TYPE-001`).
 *
 * @example
 * ```ts
 * import { Type } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { strictEqual } from "node:assert"
 *
 * const Agent = Type.make("Agent", { fields: { name: Schema.String } })
 * const Person = Type.make("Person", { supertypes: [Agent], fields: { birthDate: Schema.String } })
 *
 * const ada = Type.of(Agent, { name: "Ada Lovelace" })
 * const person = Effect.runSync(Type.refine(ada, Person, { birthDate: "1815-12-10" }))
 * strictEqual(person.type, "Person")
 * ```
 *
 * @category refinement
 * @since 0.1.0
 */
export function refine<I extends Instance<Any>, T extends Any>(
  instance: I,
  to: T,
  fields: Omit<FieldsOf<T>, keyof I["fields"]> & Partial<FieldsOf<T>>,
): Effect.Effect<Instance<T>, InvalidRefinement>;
export function refine(
  instance: Instance<Any>,
  to: Any,
  fields: Partial<FieldsOf<Any>>,
): Effect.Effect<Instance<Any>, InvalidRefinement> {
  const rejection = (message: string) =>
    new InvalidRefinement({ from: instance.type, to: to.name, message });
  if (to.name === instance.type || !Array.contains(to.ancestors, instance.type)) {
    return Effect.fail(
      rejection(`${to.name} is not a subtype of ${instance.type}; refinement only moves downward`),
    );
  }
  return Schema.decodeEffect(Schema.toType(to.schema))({ ...instance.fields, ...fields }).pipe(
    Effect.mapError((issue) => rejection(issue.message)),
    Effect.map((refined) =>
      Option.match(Option.fromNullishOr(instance.localisation), {
        onNone: () => ({ type: to.name, fields: refined, statements: instance.statements }),
        onSome: (localisation) => ({
          type: to.name,
          fields: refined,
          statements: instance.statements,
          localisation,
        }),
      }),
    ),
  );
}

/**
 * `instance` with some of its declared fields replaced, keeping its instance
 * type, so a handler declared on a supertype can change an inherited field
 * of any instance in its extent. The values are taken as already valid, as
 * {@link of}'s are.
 *
 * @example
 * ```ts
 * import { Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Work = Type.make("Work", { fields: { title: Schema.String } })
 * const Book = Type.make("Book", { supertypes: [Work], fields: { isbn: Schema.String } })
 *
 * const emma = Type.of(Book, { title: "Emma", isbn: "1" })
 * deepStrictEqual(Type.patch(emma, { title: "Persuasion" }).fields, { title: "Persuasion", isbn: "1" })
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const patch = <I extends Instance<Any>>(instance: I, fields: Partial<I["fields"]>): I => ({
  ...instance,
  fields: { ...instance.fields, ...fields },
});
