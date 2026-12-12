import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Query from "@thomasfosterau/effect-ext/Query";
import {
  Aggregate,
  Decision,
  Ontology,
  Read,
  Relationship,
  Trait,
  Transaction,
  Type,
} from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";

const { ontology, reads, types, instances } = Testing.readConformance;

describe("Read conformance", () => {
  it.effect("the in-memory implementation passes every case", () =>
    Effect.gen(function* () {
      const mismatches = yield* Testing.verifyReads((read, params, query, options) =>
        Effect.succeed(Read.evaluate(read, instances, params, query, options)),
      );
      expect(mismatches).toEqual([]);
    }),
  );

  it.effect("reports a backend that ignores the locale preferences", () =>
    Effect.gen(function* () {
      const mismatches = yield* Testing.verifyReads((read, params, query) =>
        Effect.succeed(Read.evaluate(read, instances, params, query)),
      );
      expect(mismatches.map((mismatch) => mismatch.name)).toEqual([
        "a translatable field in the preferred locale",
        "a preferred locale's prefix",
        "sorted in the served locale",
      ]);
    }),
  );

  it.effect("reports a backend that disagrees", () =>
    Effect.gen(function* () {
      const mismatches = yield* Testing.verifyReads((read, params, query) =>
        Effect.succeed(Read.evaluate(read, instances, params, query).slice(1)),
      );
      expect(mismatches.length).toBeGreaterThan(0);
      expect(mismatches[0]?.name).toBe("every instance");
    }),
  );

  it.effect("reports a row whose values differ", () =>
    Effect.gen(function* () {
      const mismatches = yield* Testing.verifyReads((read, params, query) =>
        Effect.succeed(
          Read.evaluate(read, instances, params, query).map((row) =>
            Object.assign(Object.create(null), row, { type: "Other" }),
          ),
        ),
      );
      expect(mismatches.map((mismatch) => mismatch.reason)).toContain(
        "row u-1 differs from the in-memory implementation's",
      );
    }),
  );
});

describe("Read declarations", () => {
  it("rows hold the id, the instance type, the read type's fields and the computed fields", () => {
    const rows = Read.evaluate(reads.Articles, instances, {}, Query.make());
    expect(rows.find((row) => row.id === "a-1")).toEqual({
      id: "a-1",
      type: "Article",
      title: "Analytical",
      rating: 4,
      author: "u-1",
      publishedAt: Option.some(20),
      words: 900,
      cites: ["w-1"],
      isPublished: true,
      shouted: "ANALYTICAL",
      minutes: 5,
    });
  });

  it("a supertype's read leaves out the subtype's fields", () => {
    const row = Read.evaluate(reads.Works, instances, {}, Query.make()).find(
      (each) => each.id === "a-1",
    );
    expect(row).not.toHaveProperty("words");
    expect(row?.type).toBe("Article");
  });

  it("the wire codec decodes an Exists over a relationship and refuses an unknown one", () => {
    const decode = Schema.decodeUnknownExit(reads.Works.Query);
    const exists = {
      filter: {
        _tag: "Exists",
        relationship: "author",
        filter: { _tag: "Compare", field: "address.city", op: "eq", value: "Paris" },
      },
      sort: [{ field: "isPublished", direction: "desc" }],
      offset: 0,
    };
    expect(decode(exists)._tag).toBe("Success");
    expect(decode({ ...exists, filter: { ...exists.filter, relationship: "editor" } })._tag).toBe(
      "Failure",
    );
  });

  it("refuses a supertype read on a type that is not a supertype", () => {
    expect(() =>
      Read.make("Bad", { ontology, type: types.Person, supertypes: [reads.Works] }),
    ).toThrow("not a supertype of Person");
  });

  it("refuses a computed field named after a declared field", () => {
    expect(() =>
      Read.make("Bad", {
        ontology,
        type: types.Work,
        computed: (field) => ({ title: field(Schema.String, (work) => work.title) }),
      }),
    ).toThrow("clashes with a field of the row");
  });

  it("refuses two computed fields of one name", () => {
    expect(() =>
      Read.make("Bad", {
        ontology,
        type: types.Article,
        supertypes: [reads.Works],
        computed: (field) => ({ shouted: field(Schema.String, (article) => article.title) }),
      }),
    ).toThrow("two computed fields named shouted");
  });

  it("refuses a type outside the ontology", () => {
    const Stray = Type.make("Stray", { fields: { name: Schema.String } });
    expect(() => Read.make("Strays", { ontology, type: Stray })).toThrow("not in the ontology");
  });

  it("a trait's computed field joins every read of an including type", () => {
    const Rated = Trait.make("Rated", {
      fields: { stars: Schema.Finite },
      computed: (field) => ({ good: field(Schema.Boolean, ({ stars }) => stars >= 4) }),
    });
    const Film = Type.make("Film", { fields: { title: Schema.String }, traits: [Rated] });
    const Films = Read.make("Films", { ontology: Ontology.make([Film]), type: Film });
    const film = Read.evaluate(
      Films,
      [{ id: "f-1", instance: Type.of(Film, { title: "Up", stars: 5 }) }],
      {},
      Query.where(Query.make(), Films.fields.eq("good", true)),
    );
    expect(film.map((row) => row.id)).toEqual(["f-1"]);
  });
});

describe("Testing.reads", () => {
  const Person = Type.make("Person", { fields: { name: Schema.String } });
  const Note = Type.make("Note", {
    fields: { text: Schema.String, by: Relationship.one("Person", { inverse: "notes" }) },
  });
  const notes = Ontology.make([Person, Note]);
  const People = Aggregate.make("People", {
    id: Schema.String,
    state: notes.instance(Person),
    events: [],
  });
  class Write extends Schema.TaggedClass<Write, { readonly brand: unique symbol }>()("Write", {
    text: Schema.String,
    by: Schema.String,
  }) {}
  const Notes = Aggregate.make("Notes", {
    id: Schema.String,
    state: notes.instance(Note),
    events: [],
  }).creates(Write, ({ text, by }) =>
    Effect.succeed(Decision.accept(Type.of(Note, { text, by }), [])),
  );
  const Writers = Read.make("Writers", {
    ontology: notes,
    type: Person,
    parameters: { about: Schema.String },
  }).where(({ about }) =>
    Query.exists("notes", Query.fields<{ readonly text: string }>().contains("text", about)),
  );

  it.effect("answers from the committed instances of every repository", () =>
    Effect.gen(function* () {
      const before = yield* Read.run(Writers, { about: "tea" }, Query.make());
      yield* Transaction.atomically(
        Aggregate.execute(Notes, "n-1", new Write({ text: "more tea", by: "u-1" })),
      );
      const after = yield* Read.run(Writers, { about: "tea" }, Query.make());
      expect(before).toEqual([]);
      expect(after.map((row) => row.name)).toEqual(["Ada"]);
    }).pipe(
      Effect.provide(
        Testing.reads(Writers).pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              Testing.repository(People, { given: [["u-1", Type.of(Person, { name: "Ada" })]] }),
              Testing.repository(Notes),
            ),
          ),
          Layer.provideMerge(Testing.layer),
        ),
      ),
    ),
  );
});
