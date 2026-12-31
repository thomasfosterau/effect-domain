/**
 * Correspondences: declared links from an app's types, fields and
 * relationships to terms of published ontologies (Schema.org, SKOS,
 * Wikidata), each with a strength. They are data on the declaration, named by
 * IRI, so every encoding can read them without the kernel knowing RDF.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as Type from "./Type.ts";

/**
 * How closely the app's term matches the published one: `equivalent`
 * (`owl:equivalentClass`, `owl:equivalentProperty`), `narrower` (the app's
 * term is a `rdfs:subClassOf` or `rdfs:subPropertyOf` the published one) or
 * `close` (`skos:closeMatch`: documented, never inferred from). A type's
 * `reifies` names the property its instances are statements of
 * (`Statement.reifies`); it is never inferred from either.
 *
 * @category models
 * @since 0.1.0
 */
export type Strength = "equivalent" | "narrower" | "close" | "reifies";

/**
 * One correspondence of strength `S` to the published term `iri`.
 *
 * @category models
 * @since 0.1.0
 */
export interface Correspondence<S extends Strength = Strength> {
  readonly strength: S;
  readonly iri: string;
}

/**
 * A correspondence an encoding may infer from: the app's term is the
 * published one or a specialisation of it, so its instances belong to the
 * published class too.
 *
 * @category models
 * @since 0.1.0
 */
export type Emitted = Correspondence<"equivalent" | "narrower">;

/**
 * Whether `value` is an absolute IRI: a scheme, a colon, and no whitespace or
 * characters RFC 3987 excludes. Declarations are checked with it (`TYPE-003`).
 *
 * @category predicates
 * @since 0.1.0
 */
export const isIri = (value: string): boolean =>
  /^[A-Za-z][A-Za-z0-9+.-]*:[^\s<>"{}|\\^`]+$/.test(value);

/**
 * The app's term means exactly the published term `iri`.
 *
 * @example
 * ```ts
 * import { Correspondence, Type } from "@thomasfosterau/effect-domain"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Person = Type.make("Person", {
 *   correspondences: [Correspondence.equivalent("https://schema.org/Person")],
 * })
 * deepStrictEqual(Correspondence.classesOf(Person), ["https://schema.org/Person"])
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const equivalent = (iri: string): Correspondence<"equivalent"> => ({
  strength: "equivalent",
  iri,
});

/**
 * The app's term specialises the published term `iri`: everything it
 * describes, `iri` describes too.
 *
 * @category constructors
 * @since 0.1.0
 */
export const narrower = (iri: string): Correspondence<"narrower"> => ({
  strength: "narrower",
  iri,
});

/**
 * The app's term is close to the published term `iri`, but not close enough
 * to infer from; an encoding documents it and never emits it as a type.
 *
 * @category constructors
 * @since 0.1.0
 */
export const close = (iri: string): Correspondence<"close"> => ({ strength: "close", iri });

/**
 * Whether an encoding may infer from `correspondence` (it is equivalent or
 * narrower, not close or reifies).
 *
 * @category predicates
 * @since 0.1.0
 */
export const isEmitted = (correspondence: Correspondence): correspondence is Emitted =>
  correspondence.strength === "equivalent" || correspondence.strength === "narrower";

/**
 * The term relating the app's term to the published one, for an encoding
 * that writes the correspondence out: OWL, RDFS or SKOS, chosen by strength
 * and by whether the app's term is a `class` (a type) or a `property` (a
 * field or relationship). A type that reifies a property is linked to it
 * with Wikidata's "Wikidata property" (P1687), the class-to-property link
 * Wikidata itself uses.
 *
 * @example
 * ```ts
 * import { Correspondence } from "@thomasfosterau/effect-domain"
 * import { strictEqual } from "node:assert"
 *
 * strictEqual(
 *   Correspondence.predicate(Correspondence.narrower("https://schema.org/Event"), "class"),
 *   "http://www.w3.org/2000/01/rdf-schema#subClassOf",
 * )
 * ```
 *
 * @category encodings
 * @since 0.1.0
 */
export const predicate = (correspondence: Correspondence, term: "class" | "property"): string =>
  predicates[correspondence.strength][term];

const predicates = {
  equivalent: {
    class: "http://www.w3.org/2002/07/owl#equivalentClass",
    property: "http://www.w3.org/2002/07/owl#equivalentProperty",
  },
  narrower: {
    class: "http://www.w3.org/2000/01/rdf-schema#subClassOf",
    property: "http://www.w3.org/2000/01/rdf-schema#subPropertyOf",
  },
  close: {
    class: "http://www.w3.org/2004/02/skos/core#closeMatch",
    property: "http://www.w3.org/2004/02/skos/core#closeMatch",
  },
  reifies: {
    class: "http://www.wikidata.org/prop/direct/P1687",
    property: "http://www.wikidata.org/prop/direct/P1687",
  },
} as const;

/** The annotation key a field's correspondences are stored under. */
const key = "effect-domain/correspondences";

const isCorrespondence = (value: unknown): value is Correspondence =>
  Predicate.hasProperty(value, "strength") &&
  Predicate.hasProperty(value, "iri") &&
  Predicate.isString(value.iri) &&
  (value.strength === "equivalent" ||
    value.strength === "narrower" ||
    value.strength === "close" ||
    value.strength === "reifies");

/**
 * The correspondences annotated on one field's schema, in the order given.
 *
 * @category getters
 * @since 0.1.0
 */
export const ofField = (schema: Schema.Constraint): ReadonlyArray<Correspondence> => {
  const value = Schema.resolveAnnotations(schema)?.[key];
  return Array.isArray(value) ? Array.filter(value, isCorrespondence) : [];
};

/**
 * Annotate a field's (or relationship's) schema with correspondences, after
 * any it already has. `Type.make` checks them when the field is declared
 * (`TYPE-003`).
 *
 * @example
 * ```ts
 * import { Correspondence, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Thing = Type.make("Thing", {
 *   fields: {
 *     name: Schema.String.pipe(Correspondence.annotate(Correspondence.equivalent("https://schema.org/name"))),
 *   },
 * })
 * deepStrictEqual(Correspondence.fields(Thing).name, [Correspondence.equivalent("https://schema.org/name")])
 * ```
 *
 * @category annotations
 * @since 0.1.0
 */
export const annotate =
  (...correspondences: ReadonlyArray<Correspondence>) =>
  <S extends Schema.Top>(schema: S): S["Rebuild"] =>
    schema.annotate({ [key]: [...ofField(schema), ...correspondences] });

/** `type` and every supertype, each once, nearest first. */
const lineage = (type: Type.Any): ReadonlyArray<Type.Any> =>
  Array.dedupe([type, ...Array.flatMap(type.supertypes, lineage)]);

const dedupe = (correspondences: ReadonlyArray<Correspondence>): ReadonlyArray<Correspondence> =>
  Array.dedupeWith(
    correspondences,
    (left, right) => left.strength === right.strength && left.iri === right.iri,
  );

/**
 * The published classes an instance of `type` belongs to: every term `type`
 * and its supertypes are equivalent to or narrower than, nearest first and
 * each once. The RDF encoding emits each as an `rdf:type` beside the type's
 * own; a close correspondence is never among them.
 *
 * @example
 * ```ts
 * import { Correspondence, Type } from "@thomasfosterau/effect-domain"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Event = Type.make("Event", { correspondences: [Correspondence.equivalent("https://schema.org/Event")] })
 * const Seminar = Type.make("Seminar", {
 *   supertypes: [Event],
 *   correspondences: [
 *     Correspondence.narrower("https://schema.org/EducationEvent"),
 *     Correspondence.close("http://www.wikidata.org/entity/Q667276"),
 *   ],
 * })
 * deepStrictEqual(Correspondence.classesOf(Seminar), [
 *   "https://schema.org/EducationEvent",
 *   "https://schema.org/Event",
 * ])
 * ```
 *
 * @category encodings
 * @since 0.1.0
 */
export const classesOf = (type: Type.Any): ReadonlyArray<string> =>
  Array.dedupe(
    Array.flatMap(lineage(type), (member) =>
      Array.map(
        Array.filter(member.correspondences, isEmitted),
        (correspondence) => correspondence.iri,
      ),
    ),
  );

/**
 * The correspondences of each field `type` declares or inherits, keyed by
 * field and leaving out fields with none. A field keeps its supertypes'
 * correspondences when a type narrows it, after its own.
 *
 * @category encodings
 * @since 0.1.0
 */
export const fields = (
  type: Type.Any,
): Readonly<globalThis.Record<string, ReadonlyArray<Correspondence>>> => {
  const types = lineage(type);
  return Record.filter(
    Record.map(type.fields, (_, field) =>
      dedupe(
        Array.flatMap(types, (member) =>
          Option.match(Record.get(member.declared, field), { onNone: () => [], onSome: ofField }),
        ),
      ),
    ),
    Array.isReadonlyArrayNonEmpty,
  );
};
