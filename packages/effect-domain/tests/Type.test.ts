import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { Aggregate, OpenStatement, Transaction, Type } from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import {
  Agent,
  AgentAggregate,
  Author,
  BecomeAuthor,
  BecomePerson,
  Import,
  Organization,
  Person,
  Register,
  SoleTrader,
} from "./fixtures/Agents.ts";

describe("Type.make", () => {
  it("inherits every supertype's fields, its own last", () => {
    expect(Record.keys(Author.fields)).toEqual(["name", "birthDate", "pseudonym"]);
    expect(Author.fields.name).toBe(Agent.fields.name);
    expect(Record.keys(Author.declared)).toEqual(["pseudonym"]);
  });

  it("collects ancestors across a diamond once each", () => {
    expect(SoleTrader.ancestors).toEqual(["SoleTrader", "Person", "Agent", "Organization"]);
    expect(Record.keys(SoleTrader.fields)).toEqual(["name", "birthDate", "founded", "abn"]);
  });

  it("lets a subtype narrow an inherited field, replacing its schema", () => {
    const Named = Type.make("Named", {
      supertypes: [Agent],
      fields: { name: Schema.NonEmptyString },
    });
    expect(Named.fields.name).toBe(Schema.NonEmptyString);
    expect(Schema.is(Named.schema)({ name: "" })).toBe(false);
    expect(Schema.is(Agent.schema)({ name: "" })).toBe(true);
  });

  it("rejects a field two supertypes declare with different schemas", () => {
    const firstType = Type.make("A", { fields: { code: Schema.String } });
    const secondType = Type.make("B", { fields: { code: Schema.Boolean } });
    expect(() => Type.make("C", { supertypes: [firstType, secondType] })).toThrow(
      /inherits code from A and B/,
    );
  });

  it("accepts the conflict when the subtype declares the field itself", () => {
    const firstType = Type.make("A", { fields: { code: Schema.String } });
    const secondType = Type.make("B", {
      fields: { code: Schema.String.pipe(Schema.check(Schema.isMinLength(1))) },
    });
    const thirdType = Type.make("C", {
      supertypes: [firstType, secondType],
      fields: { code: Schema.NonEmptyString },
    });
    expect(thirdType.fields.code).toBe(Schema.NonEmptyString);
  });

  it("rejects a cycle through a supertype that already descends from the type's name", () => {
    const firstType = Type.make("A");
    const secondType = Type.make("B", { supertypes: [firstType] });
    expect(() => Type.make("A", { supertypes: [secondType] })).toThrow(/already descends from A/);
    expect(() => Type.make("B", { supertypes: [secondType] })).toThrow(/already descends from B/);
  });

  it("answers subtyping by ancestry", () => {
    expect(Type.isSubtypeOf(Author, Agent)).toBe(true);
    expect(Type.isSubtypeOf(Author, Author)).toBe(true);
    expect(Type.isSubtypeOf(Person, Author)).toBe(false);
    expect(Type.isSubtypeOf(Organization, Person)).toBe(false);
  });
});

describe("Type.refine", () => {
  const ada = Type.of(Agent, { name: "Ada" }, [
    OpenStatement.make(OpenStatement.rdfType, OpenStatement.reference("https://schema.org/Place")),
  ]);

  it.effect(
    "moves an instance down to a subtype, adding its fields and keeping its statements",
    () =>
      Effect.gen(function* () {
        const author = yield* Type.refine(ada, Author, { pseudonym: "A. A. L." });
        expect(author).toEqual({
          type: "Author",
          fields: { name: "Ada", pseudonym: "A. A. L." },
          statements: ada.statements,
        });
      }),
  );

  it.effect("fails a move up, sideways or to the same type", () =>
    Effect.gen(function* () {
      const person = Type.of(Person, { name: "Ada" });
      const errors = yield* Effect.forEach(
        [Agent, Organization, Person],
        (to) => Effect.flip(Type.refine(person, to, {})),
        { concurrency: 1 },
      );
      expect(errors.map(({ to }) => to)).toEqual(["Agent", "Organization", "Person"]);
      expect(errors.every(({ message }) => message.includes("only moves downward"))).toBe(true);
    }),
  );

  it.effect("fails when the result is not a valid instance of the subtype", () =>
    Effect.gen(function* () {
      const Named = Type.make("Named", {
        supertypes: [Agent],
        fields: { name: Schema.NonEmptyString },
      });
      const nameless = Type.of(Agent, { name: "" });
      const error = yield* Effect.flip(Type.refine(nameless, Named, {}));
      expect(error).toMatchObject({ _tag: "InvalidRefinement", from: "Agent", to: "Named" });
    }),
  );
});

const backend = () => Testing.repository(AgentAggregate).pipe(Layer.provideMerge(Testing.layer));

const run = (command: Aggregate.CommandOf<typeof AgentAggregate>) =>
  Transaction.atomically(Aggregate.execute(AgentAggregate, "Q7259", command));

const stored = Transaction.atomically(
  AgentAggregate.Repository.use((repository) => repository.load("Q7259")),
);

const human = OpenStatement.make(
  OpenStatement.rdfType,
  OpenStatement.reference("http://www.wikidata.org/entity/Q5"),
);

describe("an aggregate over a type's extent", () => {
  it.effect("refines one instance downward, keeping its id and appending to its history", () =>
    Effect.gen(function* () {
      yield* run(new Register({ name: "Ada" }));
      const person = yield* run(new BecomePerson({ birthDate: "1815-12-10" }));
      const author = yield* run(new BecomeAuthor({ pseudonym: "A. A. L." }));
      expect([person.version, author.version]).toEqual([1n, 2n]);
      expect(author.state).toEqual({
        type: "Author",
        fields: { name: "Ada", birthDate: "1815-12-10", pseudonym: "A. A. L." },
        statements: [],
      });
      const entries = yield* Testing.recorded;
      expect(entries.map((entry) => [entry.id, entry.version, entry.events[0]?._tag])).toEqual([
        ["Q7259", 0n, "Registered"],
        ["Q7259", 1n, "Refined"],
        ["Q7259", 2n, "Refined"],
      ]);
    }).pipe(Effect.provide(backend())),
  );

  it.effect("rejects refining upward and writes nothing", () =>
    Effect.gen(function* () {
      yield* run(new Register({ name: "Ada" }));
      yield* run(new BecomeAuthor({ pseudonym: "A. A. L." }));
      const error = yield* Effect.flip(run(new BecomePerson({})));
      expect(error).toMatchObject({ _tag: "InvalidRefinement", from: "Author", to: "Person" });
      expect(Option.map(yield* stored, (loaded) => [loaded.version, loaded.state.type])).toEqual(
        Option.some([1n, "Author"]),
      );
      expect((yield* Testing.recorded).length).toBe(2);
    }).pipe(Effect.provide(backend())),
  );

  it.effect(
    "versions open statements with the instance, and a repeated import changes nothing",
    () =>
      Effect.gen(function* () {
        yield* run(new Register({ name: "Ada" }));
        const imported = yield* run(new Import({ statements: [human] }));
        const again = yield* run(new Import({ statements: [human] }));
        expect([imported.version, again.version]).toEqual([1n, 1n]);
        expect(again.events).toEqual([]);
        const refined = yield* run(new BecomePerson({}));
        expect(refined.state.statements).toEqual([human]);
        expect(refined.state.type).toBe("Person");
      }).pipe(Effect.provide(backend())),
  );
});
