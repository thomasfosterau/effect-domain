import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Edtf from "@thomasfosterau/effect-ext/Edtf";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  Aggregate,
  Correspondence,
  Ontology,
  OpenStatement,
  Relationship,
  Statement,
  Transaction,
  Type,
} from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";

const Person = Type.make("Person", { fields: { name: Schema.String } });
const Claim = Type.make("Claim", {
  fields: { subject: Relationship.one("Person") },
  traits: [Statement.trait],
});
const Employment = Type.make("Employment", {
  supertypes: [Claim],
  fields: { employer: Schema.String },
});
const ontology = Ontology.make([Person, Claim, Employment]);
const Claims = Aggregate.forRoot(Claim, {
  partition: Aggregate.partition(ontology, { roots: [Person, Claim] }),
  id: Schema.String,
  events: [],
});

const employment = Type.of(Employment, {
  subject: "p-1",
  employer: "Bletchley Park",
  rank: "normal",
  certainty: Option.none(),
  validPeriod: Option.none(),
});

describe("Statement.trait", () => {
  it("gives the including type and its subtypes the statement fields", () => {
    expect(Employment.traits).toEqual([Statement.trait]);
    expect(Record.keys(Employment.fields)).toEqual(
      expect.arrayContaining(["rank", "certainty", "validPeriod", "subject", "employer"]),
    );
    expect(Claims.events).toEqual([Statement.RankChanged]);
  });

  it("decodes a missing rank as normal, and an EDTF valid period", () => {
    const decoded = Schema.decodeSync(Employment.schema)({
      subject: "p-1",
      employer: "Bletchley Park",
      validPeriod: "1939-09/1945",
    });
    expect(decoded.rank).toBe("normal");
    expect(decoded.certainty).toEqual(Option.none());
    expect(Option.map(decoded.validPeriod, (period) => Edtf.format(period))).toEqual(
      Option.some("1939-09/1945"),
    );
  });

  it("lets encodings read the rank's correspondence as the type's own", () => {
    expect(Correspondence.fields(Employment).rank).toEqual([
      Correspondence.equivalent("http://wikiba.se/ontology#rank"),
    ]);
  });

  it.effect("changes the rank through the including type's aggregate", () =>
    Effect.gen(function* () {
      const preferred = yield* Transaction.atomically(
        Aggregate.execute(Claims, "s-1", new Statement.SetRank({ rank: "preferred" })),
      );
      expect(preferred.state.fields.rank).toBe("preferred");
      expect(preferred.events).toEqual([
        new Statement.RankChanged({ from: "normal", to: "preferred" }),
      ]);
      const again = yield* Transaction.atomically(
        Aggregate.execute(Claims, "s-1", new Statement.SetRank({ rank: "preferred" })),
      );
      expect(again.version).toBe(1n);
      expect(again.events).toEqual([]);
    }).pipe(
      Effect.provide(
        Testing.repository(Claims, { given: [["s-1", employment]] }).pipe(
          Layer.provideMerge(Testing.layer),
        ),
      ),
    ),
  );
});

describe("Statement.best", () => {
  const callback = (value: string, rank: Statement.Rank) => ({ value, rank });

  it("takes every preferred statement when there is one", () => {
    expect(
      Statement.best([
        callback("a", "normal"),
        callback("b", "preferred"),
        callback("c", "preferred"),
        callback("d", "deprecated"),
      ]),
    ).toEqual([callback("b", "preferred"), callback("c", "preferred")]);
  });

  it("falls back to every normal statement, never a deprecated one", () => {
    expect(
      Statement.best([
        callback("a", "deprecated"),
        callback("b", "normal"),
        callback("c", "normal"),
      ]),
    ).toEqual([callback("b", "normal"), callback("c", "normal")]);
  });

  it("returns nothing when every statement is deprecated", () => {
    expect(Statement.best([callback("a", "deprecated")])).toEqual([]);
    expect(Statement.best([])).toEqual([]);
  });
});

describe("Statement.fromTerm", () => {
  it("maps every open statement term into a value", () => {
    expect(Statement.fromTerm(OpenStatement.reference("urn:q42"))).toEqual(
      Statement.Entity.make({ ref: "urn:q42" }),
    );
    expect(Statement.fromTerm(OpenStatement.literal("Douglas", { language: "en" }))).toEqual(
      Statement.Monolingual.make({ text: "Douglas", language: "en" }),
    );
    expect(
      Statement.fromTerm(
        OpenStatement.literal("1952", { datatype: "http://www.w3.org/2001/XMLSchema#gYear" }),
      ),
    ).toEqual(
      Statement.Typed.make({
        lexical: "1952",
        datatype: "http://www.w3.org/2001/XMLSchema#gYear",
      }),
    );
    expect(Statement.fromTerm(OpenStatement.literal("42"))).toEqual(
      Statement.Text.make({ text: "42" }),
    );
  });
});

describe("Statement.generic and Statement.check", () => {
  const Agent = Type.make("Agent", {});
  const Human = Type.make("Human", { supertypes: [Agent] });
  const Place = Type.make("Place", {});
  const City = Type.make("City", { supertypes: [Place] });
  const PropertyStatement = Type.make("PropertyStatement", {
    traits: [Statement.trait, Statement.generic({ subject: "Agent" })],
  });
  const places = Ontology.make([Agent, Human, Place, City, PropertyStatement]);
  const birthPlace = Statement.Property.make({
    iri: "urn:P19",
    datatype: "Entity",
    domain: Option.some("Agent"),
    range: Option.some("Place"),
  });
  const entity = Statement.Entity.make({ ref: "c-1" });
  const violation = (statement: Statement.Checked) =>
    Statement.check(places, birthPlace, statement).pipe(
      Effect.flip,
      Effect.map(({ reason }) => reason),
    );

  it("declares the subject as a relationship and defaults qualifiers to none", () => {
    expect(places.relationships(PropertyStatement).map(({ constraint }) => constraint)).toEqual([
      "PropertyStatement.subject",
    ]);
    const decoded = Schema.decodeSync(PropertyStatement.schema)({
      subject: "h-1",
      property: "urn:P19",
      value: { _tag: "Quantity", amount: "1.50", unit: "urn:metre" },
    });
    expect(decoded.qualifiers).toEqual([]);
    expect(decoded.rank).toBe("normal");
  });

  it.effect("accepts subtypes within the domain and range, and some or no value", () =>
    Effect.gen(function* () {
      yield* Statement.check(places, birthPlace, {
        property: "urn:P19",
        subjectType: "Human",
        value: entity,
        valueType: "City",
      });
      yield* Statement.check(places, birthPlace, {
        property: "urn:P19",
        subjectType: "Agent",
        value: Statement.SomeValue.make({}),
      });
    }),
  );

  it.effect("rejects a wrong property, datatype, domain or range", () =>
    Effect.gen(function* () {
      const base = { property: "urn:P19", subjectType: "Human", value: entity, valueType: "City" };
      expect(yield* violation({ ...base, property: "urn:P20" })).toBe("property");
      expect(yield* violation({ ...base, value: Statement.Text.make({ text: "Paris" }) })).toBe(
        "datatype",
      );
      expect(yield* violation({ ...base, subjectType: "City" })).toBe("domain");
      expect(yield* violation({ ...base, subjectType: "Unknown" })).toBe("domain");
      expect(yield* violation({ ...base, valueType: "Human" })).toBe("range");
      expect(yield* violation({ property: "urn:P19", subjectType: "Human", value: entity })).toBe(
        "range",
      );
    }),
  );
});

describe("Statement.reifies and Statement.typeFor", () => {
  const p108 = "http://www.wikidata.org/prop/direct/P108";
  const Organisation = Type.make("Organisation", {});
  const Employ = Type.make("Employment", {
    correspondences: [Statement.reifies(p108)],
    fields: { employee: Relationship.one("Person"), employer: Relationship.one("Organisation") },
  });
  const Internship = Type.make("Internship", { supertypes: [Employ] });
  const work = Ontology.make([Person, Organisation, Employ, Internship]);

  it("finds the type that declares it, not its subtypes, and none for other properties", () => {
    expect(Option.map(Statement.typeFor(work, p108), (type) => type.name)).toEqual(
      Option.some("Employment"),
    );
    expect(Statement.typeFor(work, "http://www.wikidata.org/prop/direct/P19")).toEqual(
      Option.none(),
    );
  });

  it("is neither inferred from nor emitted as a class", () => {
    expect(Correspondence.classesOf(Employ)).toEqual([]);
    expect(Correspondence.predicate(Statement.reifies(p108), "class")).toBe(
      "http://www.wikidata.org/prop/direct/P1687",
    );
  });

  it("refuses two types reifying one property, a type reifying two, and a field reifying", () => {
    const Job = Type.make("Job", { correspondences: [Statement.reifies(p108)] });
    expect(() => Ontology.make([Person, Organisation, Employ, Job])).toThrow(
      "Employment and Job both reify",
    );
    expect(() =>
      Type.make("Both", {
        correspondences: [
          Statement.reifies(p108),
          Statement.reifies("http://www.wikidata.org/prop/direct/P69"),
        ],
      }),
    ).toThrow("reifies more than one property");
    expect(() =>
      Type.make("Field", {
        fields: { employer: Schema.String.pipe(Correspondence.annotate(Statement.reifies(p108))) },
      }),
    ).toThrow("only a type reifies a property");
  });

  it.effect("refuses property statements of a reified property", () =>
    Effect.gen(function* () {
      const employer = Statement.Property.make({
        iri: p108,
        datatype: "Entity",
        domain: Option.none(),
        range: Option.none(),
      });
      const violation = yield* Effect.flip(
        Statement.check(work, employer, {
          property: p108,
          subjectType: "Person",
          value: Statement.Entity.make({ ref: "o-1" }),
          valueType: "Organisation",
        }),
      );
      expect(violation.reason).toBe("reified");
    }),
  );
});
