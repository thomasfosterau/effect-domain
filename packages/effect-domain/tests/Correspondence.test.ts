import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { Correspondence, Errors, Type } from "@thomasfosterau/effect-domain";

const schema = (term: string) => `https://schema.org/${term}`;
const wikidata = (item: string) => `http://www.wikidata.org/entity/${item}`;

const Event = Type.make("Event", {
  correspondences: [Correspondence.equivalent(schema("Event"))],
  fields: {
    name: Schema.String.pipe(Correspondence.annotate(Correspondence.equivalent(schema("name")))),
    startDate: Schema.optionalKey(Schema.String).pipe(
      Correspondence.annotate(Correspondence.equivalent(schema("startDate"))),
    ),
    capacity: Schema.Int,
  },
});
const Course = Type.make("Course", {
  correspondences: [Correspondence.equivalent(schema("Course"))],
});
/** Narrower than one published class and close to another, under two supertypes. */
const Seminar = Type.make("Seminar", {
  supertypes: [Event, Course],
  correspondences: [
    Correspondence.narrower(schema("EducationEvent")),
    Correspondence.close(wikidata("Q667276")),
  ],
  fields: {
    name: Schema.NonEmptyString.pipe(
      Correspondence.annotate(Correspondence.close("http://purl.org/dc/terms/title")),
    ),
  },
});

describe("Correspondence on types", () => {
  it("keeps a type's own correspondences as declared", () => {
    expect(Seminar.correspondences).toEqual([
      { strength: "narrower", iri: schema("EducationEvent") },
      { strength: "close", iri: wikidata("Q667276") },
    ]);
    expect(Type.make("Plain").correspondences).toEqual([]);
  });

  it("emits equivalent and narrower terms of the type and every supertype, never close", () => {
    expect(Correspondence.classesOf(Seminar)).toEqual([
      schema("EducationEvent"),
      schema("Event"),
      schema("Course"),
    ]);
  });

  it("emits a term shared across a diamond once", () => {
    const Talk = Type.make("Talk", {
      supertypes: [Seminar, Course],
      correspondences: [Correspondence.narrower(schema("Event"))],
    });
    expect(Correspondence.classesOf(Talk)).toEqual([
      schema("Event"),
      schema("EducationEvent"),
      schema("Course"),
    ]);
  });
});

describe("Correspondence on fields", () => {
  it("reads a field's annotation, through optionalKey too", () => {
    expect(Correspondence.ofField(Event.fields.startDate)).toEqual([
      Correspondence.equivalent(schema("startDate")),
    ]);
    expect(Correspondence.ofField(Event.fields.capacity)).toEqual([]);
  });

  it("appends to correspondences a schema already has", () => {
    const field = Schema.String.pipe(
      Correspondence.annotate(Correspondence.equivalent(schema("name"))),
      Correspondence.annotate(Correspondence.close(wikidata("P2561"))),
    );
    expect(Correspondence.ofField(field)).toEqual([
      Correspondence.equivalent(schema("name")),
      Correspondence.close(wikidata("P2561")),
    ]);
  });

  it("keeps an inherited field's correspondences when a subtype narrows it, its own first", () => {
    expect(Correspondence.fields(Seminar)).toEqual({
      name: [
        Correspondence.close("http://purl.org/dc/terms/title"),
        Correspondence.equivalent(schema("name")),
      ],
      startDate: [Correspondence.equivalent(schema("startDate"))],
    });
  });
});

describe("Correspondence.predicate", () => {
  it("names the OWL, RDFS or SKOS term by strength and kind of term", () => {
    const iri = schema("Thing");
    expect(Correspondence.predicate(Correspondence.equivalent(iri), "class")).toBe(
      "http://www.w3.org/2002/07/owl#equivalentClass",
    );
    expect(Correspondence.predicate(Correspondence.equivalent(iri), "property")).toBe(
      "http://www.w3.org/2002/07/owl#equivalentProperty",
    );
    expect(Correspondence.predicate(Correspondence.narrower(iri), "property")).toBe(
      "http://www.w3.org/2000/01/rdf-schema#subPropertyOf",
    );
    expect(Correspondence.predicate(Correspondence.close(iri), "class")).toBe(
      "http://www.w3.org/2004/02/skos/core#closeMatch",
    );
  });
});

describe("Correspondence declarations (TYPE-003)", () => {
  it.each(["schema:Event", "urn:isbn:0451450523", "http://example.com/a#b"])(
    "accepts the absolute IRI %s",
    (iri) => {
      expect(Correspondence.isIri(iri)).toBe(true);
    },
  );

  it.each(["Event", "/relative/path", "https://schema.org/has space", "1http://x", ""])(
    "rejects %j",
    (iri) => {
      expect(Correspondence.isIri(iri)).toBe(false);
    },
  );

  it("throws DeclarationError for a type corresponding to a malformed IRI", () => {
    expect(() =>
      Type.make("Bad", { correspondences: [Correspondence.equivalent("Event")] }),
    ).toThrow(Errors.DeclarationError);
  });

  it("throws DeclarationError for a field corresponding to a malformed IRI", () => {
    expect(() =>
      Type.make("Bad", {
        fields: {
          name: Schema.String.pipe(Correspondence.annotate(Correspondence.close("name"))),
        },
      }),
    ).toThrow(/Bad\.name corresponds to "name"/);
  });

  it("throws DeclarationError for one IRI named with two strengths", () => {
    expect(() =>
      Type.make("Bad", {
        correspondences: [
          Correspondence.equivalent(schema("Event")),
          Correspondence.close(schema("Event")),
        ],
      }),
    ).toThrow(/more than once/);
  });
});
