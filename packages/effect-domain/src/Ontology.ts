/**
 * An ontology: the application's types, closed under their supertypes. It
 * answers what a type's extent is (the type and all its subtypes) and gives
 * the schema of an instance anywhere in it, which is the state an aggregate
 * declared on that type stores.
 *
 * @since 0.1.0
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { DeclarationError } from "./Errors.ts";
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
}

/** {@link Ontology} with its type parameters erased, as {@link make} builds it. */
interface Erased {
  readonly types: ReadonlyArray<Type.Any>;
  readonly get: (name: string) => Option.Option<Type.Any>;
  readonly extent: (type: Type.Any) => ReadonlyArray<Type.Any>;
  readonly instance: (type: Type.Any) => Schema.Top;
  readonly isIn: (type: Type.Any) => (instance: Type.Instance<Type.Any>) => boolean;
}

/**
 * Collect `types` into an ontology. Throws `DeclarationError` when two
 * distinct types share a name, or a type's supertype is not listed
 * (`TYPE-002`).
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
  const twin = Arr.findFirst(types, (type) =>
    Arr.findFirst(types, (other) => other !== type && other.name === type.name),
  );
  if (Option.isSome(twin)) {
    throw new DeclarationError({
      type: twin.value.name,
      message: `two distinct types are named ${twin.value.name}`,
    });
  }
  const orphan = Arr.findFirst(types, (type) =>
    Option.map(
      Arr.findFirst(type.supertypes, (supertype) => !Arr.contains(types, supertype)),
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
  const listed = Arr.dedupe(types);
  const extent = (type: Type.Any): ReadonlyArray<Type.Any> =>
    Arr.filter(listed, (candidate) => Arr.contains(candidate.ancestors, type.name));
  return {
    types: listed,
    get: (name) => Arr.findFirst(listed, (type) => type.name === name),
    extent,
    instance: (type) => Schema.Union(Arr.map(extent(type), (member) => member.instance)),
    isIn: (type) => (instance) => Arr.some(extent(type), (member) => member.name === instance.type),
  };
}
