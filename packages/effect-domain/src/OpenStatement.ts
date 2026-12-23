/**
 * Open statements: properties and values an instance carries beyond its
 * declared fields, as an import (from Wikidata, say) supplied them. The
 * domain carries and re-emits them but never interprets them, and they are
 * versioned with the instance like its declared fields.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * A value naming another thing by IRI, such as a Wikidata item or an RDF
 * class.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Reference = Schema.TaggedStruct("Reference", { iri: Schema.String });

/**
 * @category models
 * @since 0.1.0
 */
export type Reference = typeof Reference.Type;

/**
 * A value given as text: its lexical form, with the datatype IRI or language
 * tag the source stated, if any.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Literal = Schema.TaggedStruct("Literal", {
  lexical: Schema.String,
  datatype: Schema.OptionFromOptionalKey(Schema.String),
  language: Schema.OptionFromOptionalKey(Schema.String),
});

/**
 * @category models
 * @since 0.1.0
 */
export type Literal = typeof Literal.Type;

/**
 * The value of an open statement.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Term = Schema.Union([Reference, Literal]);

/**
 * @category models
 * @since 0.1.0
 */
export type Term = typeof Term.Type;

/**
 * One open statement: a property, named by IRI, and its value.
 *
 * @category schemas
 * @since 0.1.0
 */
export const OpenStatement = Schema.Struct({ property: Schema.String, value: Term });

/**
 * @category models
 * @since 0.1.0
 */
export type OpenStatement = typeof OpenStatement.Type;

/**
 * An instance's open statements, in the order received. A handler may
 * replace or {@link merge} them, and should never branch on them: they are
 * not part of the model it decides on.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Statements = Schema.Array(OpenStatement);

/**
 * @category models
 * @since 0.1.0
 */
export type Statements = typeof Statements.Type;

/**
 * The IRI of `rdf:type`, the property an import uses to assert a class.
 *
 * @category constants
 * @since 0.1.0
 */
export const rdfType = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

/**
 * No open statements.
 *
 * @category constructors
 * @since 0.1.0
 */
export const empty: Statements = [];

/**
 * A {@link Reference} to `iri`.
 *
 * @category constructors
 * @since 0.1.0
 */
export const reference = (iri: string): Reference => Reference.make({ iri });

/**
 * A {@link Literal} with its lexical form and, optionally, a datatype IRI or
 * a language tag.
 *
 * @category constructors
 * @since 0.1.0
 */
export const literal = (
  lexical: string,
  options: { readonly datatype?: string; readonly language?: string } = {},
): Literal =>
  Literal.make({
    lexical,
    datatype: Option.fromUndefinedOr(options.datatype),
    language: Option.fromUndefinedOr(options.language),
  });

/**
 * One open statement.
 *
 * @category constructors
 * @since 0.1.0
 */
export const make = (property: string, value: Term): OpenStatement => ({ property, value });

/**
 * `self` followed by every statement of `that` it does not already hold, so
 * re-importing the same source changes nothing.
 *
 * @example
 * ```ts
 * import { OpenStatement } from "@thomasfosterau/effect-domain"
 * import { strictEqual } from "node:assert"
 *
 * const born = OpenStatement.make("http://www.wikidata.org/prop/direct/P569", OpenStatement.literal("1815-12-10"))
 * const merged = OpenStatement.merge([born], [born])
 * strictEqual(merged.length, 1)
 * ```
 *
 * @category combinators
 * @since 0.1.0
 */
export const merge = (self: Statements, that: Statements): Statements =>
  Array.appendAll(
    self,
    Array.dedupeWith(
      Array.filter(that, (statement) => !Array.contains(self, statement)),
      Equal.equals,
    ),
  );

const isReference = Schema.is(Reference);

/**
 * The classes the statements assert by `rdf:type`. They are never the
 * instance's type, and may contradict the ontology.
 *
 * @category accessors
 * @since 0.1.0
 */
export const assertedClasses = (statements: Statements): ReadonlyArray<string> =>
  Array.dedupe(
    Array.flatMap(statements, ({ property, value }) =>
      property === rdfType && isReference(value) ? [value.iri] : [],
    ),
  );
