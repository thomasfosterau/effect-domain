/**
 * An ontology: the application's types, closed under their supertypes, and
 * the relationships between them. It answers what a type's extent is (the
 * type and all its subtypes), gives the schema of an instance anywhere in it,
 * which is the state an aggregate declared on that type stores, and resolves
 * each type's relationships and inverses.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { DeclarationError } from "./Errors.ts";
import * as Relationship from "./Relationship.ts";
import type * as Type from "./Type.ts";

/**
 * The types among `Types` in `T`'s extent: `T` and every subtype of it.
 *
 * @category type-level
 * @since 0.1.0
 */
export type ExtentOf<Types extends Type.Any, T extends Type.Any> = Types extends Type.Any
  ? T["name"] extends Types["ancestors"][number]
    ? Types
    : never
  : never;

/**
 * An ontology. Build one with {@link make}.
 *
 * @category models
 * @since 0.1.0
 */
export interface Ontology<Types extends Type.Any> {
  readonly types: ReadonlyArray<Types>;
  /** The type named `name`. */
  readonly get: (name: string) => Option.Option<Types>;
  /** `type`'s extent: itself and every subtype, in declaration order. */
  readonly extent: <T extends Types>(type: T) => ReadonlyArray<ExtentOf<Types, T>>;
  /**
   * An instance whose instance type is anywhere in `type`'s extent, tagged by
   * its `type`. An aggregate declared on `type` stores this as its state.
   */
  readonly instance: <T extends Types>(
    type: T,
  ) => Schema.Codec<Type.Instance<ExtentOf<Types, T>>, Type.InstanceEncoded<ExtentOf<Types, T>>>;
  /** Whether `instance` belongs to `type`'s extent. */
  readonly isIn: <T extends Types>(
    type: T,
  ) => (instance: Type.Instance<Types>) => instance is Type.Instance<ExtentOf<Types, T>>;
  /** The relationships an instance of `type` has: its own and its supertypes', in field order. */
  readonly relationships: (type: Types) => ReadonlyArray<Relationship.Relationship>;
  /** The inverses that reach an instance of `type`: those whose range is `type` or a supertype. */
  readonly inverses: (type: Types) => ReadonlyArray<Relationship.Inverse>;
  /**
   * The encoded target ids each relationship of `instance` holds, for a
   * backend to check; none for an instance whose type is not in the ontology.
   */
  readonly targets: (instance: Type.Instance<Type.Any>) => ReadonlyArray<Relationship.Targets>;
}

/** {@link Ontology} with its type parameters erased, as {@link make} builds it. */
interface Erased {
  readonly types: ReadonlyArray<Type.Any>;
  readonly get: (name: string) => Option.Option<Type.Any>;
  readonly extent: (type: Type.Any) => ReadonlyArray<Type.Any>;
  readonly instance: (type: Type.Any) => Schema.Top;
  readonly isIn: (type: Type.Any) => (instance: Type.Instance<Type.Any>) => boolean;
  readonly relationships: (type: Type.Any) => ReadonlyArray<Relationship.Relationship>;
  readonly inverses: (type: Type.Any) => ReadonlyArray<Relationship.Inverse>;
  readonly targets: (instance: Type.Instance<Type.Any>) => ReadonlyArray<Relationship.Targets>;
}

/**
 * Collect `types` into an ontology. Throws `DeclarationError` when two
 * distinct types share a name, or a type's supertype is not listed
 * (`TYPE-002`); when a relationship's range is not listed, a type
 * redeclares an inherited relationship other than by narrowing its range
 * (with the same cardinality and inverse), or redeclares a plain field as a
 * relationship; or when an inverse's name is already a field, or another
 * inverse, of a type in its range (`REL-002`); or when two types reify one
 * property (`Statement.reifies`).
 *
 * @example
 * ```ts
 * import { Ontology, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Agent = Type.make("Agent", { fields: { name: Schema.String } })
 * const Person = Type.make("Person", { supertypes: [Agent] })
 * const Organization = Type.make("Organization", { supertypes: [Agent] })
 *
 * const ontology = Ontology.make([Agent, Person, Organization])
 * deepStrictEqual(ontology.extent(Agent).map((type) => type.name), ["Agent", "Person", "Organization"])
 * deepStrictEqual(ontology.extent(Person).map((type) => type.name), ["Person"])
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export function make<const Types extends ReadonlyArray<Type.Any>>(
  types: Types,
): Ontology<Types[number]>;
export function make(types: ReadonlyArray<Type.Any>): Erased {
  const twin = Array.findFirst(types, (type) =>
    Array.findFirst(types, (other) => other !== type && other.name === type.name),
  );
  if (Option.isSome(twin)) {
    throw new DeclarationError({
      type: twin.value.name,
      message: `two distinct types are named ${twin.value.name}`,
    });
  }
  const orphan = Array.findFirst(types, (type) =>
    Option.map(
      Array.findFirst(type.supertypes, (supertype) => !Array.contains(types, supertype)),
      (supertype) => [type, supertype] as const,
    ),
  );
  if (Option.isSome(orphan)) {
    const [type, supertype] = orphan.value;
    throw new DeclarationError({
      type: type.name,
      message: `${type.name}'s supertype ${supertype.name} is not in the ontology`,
    });
  }
  const listed = Array.dedupe(types);
  checkReified(listed);
  const get = (name: string) => Array.findFirst(listed, (type) => type.name === name);
  const extent = (type: Type.Any): ReadonlyArray<Type.Any> =>
    Array.filter(listed, (candidate) => Array.contains(candidate.ancestors, type.name));
  Array.forEach(listed, (type) => checkRelationships(type, get));
  const relationships = (type: Type.Any) => resolveRelationships(type, get);
  const allInverses = Array.flatMap(listed, (type) =>
    Array.getSomes(
      Array.map(relationships(type), (relationship) =>
        relationship.domain === type
          ? Option.map(relationship.inverse, (name): Relationship.Inverse => ({
              name,
              of: relationship,
            }))
          : Option.none(),
      ),
    ),
  );
  const inverses = (type: Type.Any): ReadonlyArray<Relationship.Inverse> =>
    Array.filter(allInverses, (inverse) => Array.contains(type.ancestors, inverse.of.range.name));
  Array.forEach(listed, (type) => {
    const names = [
      ...Record.keys(type.fields),
      ...Array.map(inverses(type), (inverse) => inverse.name),
    ];
    const clash = Array.findFirst(names, (name, index) =>
      Array.contains(names.slice(0, index), name),
    );
    if (Option.isSome(clash)) {
      throw new DeclarationError({
        type: type.name,
        message: `the inverse ${clash.value} clashes with another field or inverse of ${type.name}`,
      });
    }
  });
  return {
    types: listed,
    get,
    extent,
    instance: (type) => Schema.Union(Array.map(extent(type), (member) => member.instance)),
    isIn: (type) => (instance) =>
      Array.some(extent(type), (member) => member.name === instance.type),
    relationships,
    inverses,
    targets: (instance) =>
      Option.match(get(instance.type), {
        onNone: () => [],
        onSome: (type) =>
          Array.map(relationships(type), (relationship) => ({
            relationship,
            ids: encodeTargets(relationship, instance.fields),
          })),
      }),
  };
}

/** Throws `DeclarationError` when two types reify one property. */
const checkReified = (types: ReadonlyArray<Type.Any>): void => {
  const reified = Array.flatMap(types, (type) =>
    Array.map(
      Array.filter(type.correspondences, (correspondence) => correspondence.strength === "reifies"),
      (correspondence) => [type, correspondence.iri] as const,
    ),
  );
  const twice = Array.findFirst(reified, ([type, iri], index) =>
    Option.map(
      Array.findFirst(reified.slice(index + 1), ([, other]) => other === iri),
      ([other]) => [type, other, iri] as const,
    ),
  );
  if (Option.isSome(twice)) {
    const [type, other, iri] = twice.value;
    throw new DeclarationError({
      type: other.name,
      message: `${type.name} and ${other.name} both reify ${iri}`,
    });
  }
};

/** The field schema `type`'s supertypes give `field`, when one does. */
const inheritedField = (type: Type.Any, field: string): Option.Option<Schema.Constraint> =>
  Array.findFirst(type.supertypes, (supertype) => Record.get(supertype.fields, field));

/** What is wrong with the relationship `type` declares or redeclares as `field`, if anything. */
const relationshipProblem = (
  type: Type.Any,
  field: string,
  schema: Schema.Constraint,
  get: (name: string) => Option.Option<Type.Any>,
): Option.Option<string> => {
  const own = Relationship.declarationOf(schema);
  const inherited = Option.map(inheritedField(type, field), Relationship.declarationOf);
  if (Option.isSome(own) && Option.isNone(get(own.value.range))) {
    return Option.some(`${type.name}.${field}'s range ${own.value.range} is not in the ontology`);
  }
  if (Option.isNone(inherited)) {
    return Option.none();
  }
  const before = inherited.value;
  if (Option.isNone(before)) {
    return Option.isSome(own)
      ? Option.some(`${type.name} cannot redeclare the plain field ${field} as a relationship`)
      : Option.none();
  }
  if (Option.isNone(own)) {
    return Option.some(`${type.name} must redeclare the relationship ${field} as a relationship`);
  }
  const after = own.value;
  const narrows = Option.exists(get(after.range), (range) =>
    Array.contains(range.ancestors, before.value.range),
  );
  const kept =
    after.cardinality === before.value.cardinality &&
    Option.makeEquivalence((left: string, right: string) => left === right)(
      after.inverse,
      before.value.inverse,
    );
  return narrows && kept
    ? Option.none()
    : Option.some(
        `${type.name}.${field} must keep its cardinality and inverse and narrow its range ${before.value.range}`,
      );
};

const checkRelationships = (type: Type.Any, get: (name: string) => Option.Option<Type.Any>) => {
  const problem = Array.findFirst(Record.toEntries(type.declared), ([field, schema]) =>
    relationshipProblem(type, field, schema, get),
  );
  if (Option.isSome(problem)) {
    throw new DeclarationError({ type: type.name, message: problem.value });
  }
};

const resolveRelationships = (
  type: Type.Any,
  get: (name: string) => Option.Option<Type.Any>,
): ReadonlyArray<Relationship.Relationship> =>
  Array.getSomes(
    Array.map(Record.toEntries(type.fields), ([name, schema]) =>
      Option.flatMap(Relationship.declarationOf(schema), (declaration) =>
        Option.map(get(declaration.range), (range): Relationship.Relationship => {
          const declarers = Array.filter(
            Array.getSomes(Array.map(type.ancestors, get)),
            (ancestor) =>
              Option.isSome(
                Option.flatMap(Record.get(ancestor.declared, name), Relationship.declarationOf),
              ),
          );
          const domain = Option.getOrElse(
            Array.findFirst(declarers, (declarer) =>
              Array.every(
                declarers,
                (other) => other === declarer || !Array.contains(declarer.ancestors, other.name),
              ),
            ),
            () => type,
          );
          return {
            name,
            domain,
            range,
            cardinality: declaration.cardinality,
            inverse: declaration.inverse,
            id: declaration.id,
            constraint: Relationship.constraintName(domain.name, name),
          };
        }),
      ),
    ),
  );

/** A field's value, or what it holds when it is an `Option`. */
const present = (value: Option.Option<unknown>): Option.Option<unknown> =>
  Option.flatMap(value, (held) => (Option.isOption(held) ? held : Option.some(held)));

const encodeTargets = (
  relationship: Relationship.Relationship,
  fields: Type.FieldsOf<Type.Any>,
): ReadonlyArray<string> =>
  Option.match(present(Record.get(fields, relationship.name)), {
    onNone: () => [],
    onSome: (value) =>
      relationship.cardinality === "many"
        ? Schema.encodeUnknownSync(Schema.Array(relationship.id))(value)
        : [Schema.encodeUnknownSync(relationship.id)(value)],
  });
