import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  Aggregate,
  Correspondence,
  Ontology,
  Relationship,
  Transaction,
  Type,
} from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import {
  Agents,
  Book,
  Catalogue,
  Membership,
  Memberships,
  Organization,
  Person,
  Enter,
  Work,
  Works,
} from "./fixtures/Relationships.ts";

const summary = (relationship: Relationship.Relationship) => ({
  name: relationship.name,
  domain: relationship.domain.name,
  range: relationship.range.name,
  cardinality: relationship.cardinality,
  inverse: Option.getOrUndefined(relationship.inverse),
  constraint: relationship.constraint,
});

describe("Relationship declarations", () => {
  it("stores a relationship as an id field of its subject", () => {
    const work = Type.of(Work, { title: "Notes", creator: "ada", cites: ["menabrea"] });
    expect(Schema.is(Work.schema)(work.fields)).toBe(true);
    expect(Schema.is(Work.schema)({ ...work.fields, creator: ["ada"] })).toBe(false);
  });

  it("holds an optional relationship as an Option, with no target when it is none", () => {
    const EventId = Schema.String.pipe(Schema.brand("EventId"));
    const Event = Type.make("Event");
    const Period = Type.make("Period", {
      fields: { beginsWith: Relationship.optional("Event", { id: EventId, inverse: "begins" }) },
    });
    const ontology = Ontology.make([Event, Period]);
    const begun = Type.of(Period, { beginsWith: Option.some(EventId.make("storming")) });

    expect(ontology.relationships(Period).map(summary)).toEqual([
      {
        name: "beginsWith",
        domain: "Period",
        range: "Event",
        cardinality: "one",
        inverse: "begins",
        constraint: "Period.beginsWith",
      },
    ]);
    expect(ontology.targets(begun).map(({ ids }) => ids)).toEqual([["storming"]]);
    expect(
      ontology.targets(Type.of(Period, { beginsWith: Option.none() })).map(({ ids }) => ids),
    ).toEqual([[]]);
    expect(Schema.encodeSync(Period.schema)({ beginsWith: Option.none() })).toEqual({
      beginsWith: null,
    });
  });

  it("resolves a type's relationships, inherited and narrowed", () => {
    expect(Catalogue.relationships(Work).map(summary)).toEqual([
      {
        name: "creator",
        domain: "Work",
        range: "Agent",
        cardinality: "one",
        inverse: "works",
        constraint: "Work.creator",
      },
      {
        name: "cites",
        domain: "Work",
        range: "Work",
        cardinality: "many",
        inverse: "citedBy",
        constraint: "Work.cites",
      },
    ]);
    expect(Catalogue.relationships(Book).map(summary)).toEqual([
      expect.objectContaining({ name: "creator", domain: "Work", range: "Person" }),
      expect.objectContaining({ name: "cites", domain: "Work", range: "Work" }),
    ]);
  });

  it("derives the inverses that reach each type, from the widest range", () => {
    const inverses = (type: Parameters<typeof Catalogue.inverses>[0]) =>
      Catalogue.inverses(type).map((inverse) => [inverse.name, inverse.of.constraint]);
    expect(inverses(Person)).toEqual([
      ["works", "Work.creator"],
      ["memberships", "Membership.member"],
    ]);
    expect(inverses(Organization)).toEqual([
      ["works", "Work.creator"],
      ["members", "Membership.organization"],
    ]);
    expect(inverses(Book)).toEqual([["citedBy", "Work.cites"]]);
  });

  it("lists an instance's encoded targets", () => {
    const book = Type.of(Book, { title: "Sketch", creator: "ada", cites: ["a", "b"] });
    expect(
      Catalogue.targets(book).map(({ relationship, ids }) => [relationship.name, ids]),
    ).toEqual([
      ["creator", ["ada"]],
      ["cites", ["a", "b"]],
    ]);
  });

  it("reads the declaration back from a field's schema, through optionalKey", () => {
    const declaration = Relationship.declarationOf(
      Schema.optionalKey(Relationship.one("Agent", { inverse: "works" })),
    );
    expect(Option.map(declaration, ({ range, cardinality }) => [range, cardinality])).toEqual(
      Option.some(["Agent", "one"]),
    );
    expect(Relationship.declarationOf(Schema.String)).toEqual(Option.none());
  });

  it("keeps the declaration when a correspondence annotates the field", () => {
    const creator = Relationship.one("Agent").pipe(
      Correspondence.annotate(Correspondence.equivalent("https://schema.org/creator")),
    );
    expect(Option.map(Relationship.declarationOf(creator), ({ range }) => range)).toEqual(
      Option.some("Agent"),
    );
  });
});

describe("Ontology.make with relationships", () => {
  const Place = Type.make("Place", { fields: { name: Schema.String } });

  it("rejects a range that is not in the ontology", () => {
    const Visit = Type.make("Visit", { fields: { at: Relationship.one("Place") } });
    expect(() => Ontology.make([Visit])).toThrow(/Visit.at's range Place is not in the ontology/);
  });

  it("rejects a redeclaration that widens the range or changes the cardinality", () => {
    const Wider = Type.make("Wider", {
      supertypes: [Book],
      fields: { creator: Relationship.one("Agent", { inverse: "works" }) },
    });
    expect(() => Ontology.make([...Catalogue.types, Wider])).toThrow(/narrow its range Person/);
    const Many = Type.make("Many", {
      supertypes: [Work],
      fields: { cites: Relationship.many("Book", { inverse: "cited" }) },
    });
    expect(() => Ontology.make([...Catalogue.types, Many])).toThrow(
      /must keep its cardinality and inverse/,
    );
  });

  it("rejects a plain field redeclared as a relationship", () => {
    const Named = Type.make("Named", {
      supertypes: [Place],
      fields: { name: Relationship.one("Place") },
    });
    expect(() => Ontology.make([Place, Named])).toThrow(/cannot redeclare the plain field name/);
  });

  it("rejects an inverse that clashes with a field or another inverse of its range", () => {
    const Visit = Type.make("Visit", {
      fields: { at: Relationship.one("Place", { inverse: "name" }) },
    });
    expect(() => Ontology.make([Place, Visit])).toThrow(/inverse name clashes/);
    const Arrival = Type.make("Arrival", {
      fields: { at: Relationship.one("Place", { inverse: "visits" }) },
    });
    const Departure = Type.make("Departure", {
      fields: { from: Relationship.one("Place", { inverse: "visits" }) },
    });
    expect(() => Ontology.make([Place, Arrival, Departure])).toThrow(/inverse visits clashes/);
  });
});

describe("Relationship ranges at commit", () => {
  const ontology = { ontology: Catalogue };
  const backend = () =>
    Layer.mergeAll(
      Testing.repository(Agents, ontology),
      Testing.repository(Works, ontology),
      Testing.repository(Memberships, ontology),
    ).pipe(Layer.provideMerge(Testing.layer));

  const enter = (type: Type.Any, fields: Record.ReadonlyRecord<string, unknown>) =>
    new Enter({ type: type.name, fields });

  const given = Effect.all(
    [
      Transaction.atomically(Aggregate.send(Agents, "ada", enter(Person, { name: "Ada" }))),
      Transaction.atomically(Aggregate.send(Agents, "acme", enter(Organization, { name: "Acme" }))),
    ],
    { concurrency: 1 },
  );

  const work = (id: string, type: Type.Any, fields: Record.ReadonlyRecord<string, unknown>) =>
    Transaction.atomically(Aggregate.send(Works, id, enter(type, fields)));
  const membership = (id: string, fields: Record.ReadonlyRecord<string, unknown>) =>
    Transaction.atomically(Aggregate.send(Memberships, id, enter(Membership, fields)));

  it.effect("accepts a target anywhere in the range's extent", () =>
    Effect.gen(function* () {
      yield* given;
      yield* work("w-1", Work, { title: "Notes", creator: "acme", cites: [] });
      const book = yield* work("b-1", Book, { title: "Sketch", creator: "ada", cites: ["w-1"] });
      expect(book.version).toBe(0n);
    }).pipe(Effect.provide(backend())),
  );

  it.effect("rejects a target outside a narrowed range and writes nothing", () =>
    Effect.gen(function* () {
      yield* given;
      const error = yield* Effect.flip(
        work("b-1", Book, { title: "Sketch", creator: "acme", cites: [] }),
      );
      expect(error).toMatchObject({
        _tag: "RelationshipOutOfRange",
        aggregate: "Work",
        id: "b-1",
        relationship: "Work.creator",
        range: "Person",
        detail: Option.some("Key (creator)=(acme) is not an instance of Person."),
      });
      const stored = yield* Transaction.atomically(
        Effect.flatMap(Works.Repository, (repository) => repository.load("b-1")),
      );
      expect(stored).toEqual(Option.none());
      expect((yield* Testing.recorded).length).toBe(2);
    }).pipe(Effect.provide(backend())),
  );

  it.effect("rejects a target that does not exist, in a to-many relationship", () =>
    Effect.gen(function* () {
      yield* given;
      const error = yield* Effect.flip(
        work("w-1", Work, { title: "Notes", creator: "ada", cites: ["w-9"] }),
      );
      expect(error).toMatchObject({ relationship: "Work.cites", range: "Work" });
    }).pipe(Effect.provide(backend())),
  );

  it.effect("checks both ends of a reified relationship", () =>
    Effect.gen(function* () {
      yield* given;
      const joined = yield* membership("m-1", {
        member: "ada",
        organization: "acme",
        since: "1843",
      });
      expect(joined.state.type).toBe("Membership");
      const swapped = yield* Effect.flip(
        membership("m-2", { member: "acme", organization: "ada", since: "1843" }),
      );
      expect(swapped).toMatchObject({ relationship: "Membership.member", range: "Person" });
    }).pipe(Effect.provide(backend())),
  );

  it("declares a rejection for every relationship of the aggregate's extent", () => {
    expect(Record.keys(Works.constraints)).toEqual(["Work.creator", "Work.cites"]);
    expect(Record.keys(Agents.constraints)).toEqual([]);
  });
});
