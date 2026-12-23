import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  Aggregate,
  Ontology,
  Relationship,
  Transaction,
  Type,
} from "@thomasfosterau/effect-domain";
import { DeclarationError } from "@thomasfosterau/effect-domain/Errors";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import {
  Audiobook,
  BecomeBook,
  Book,
  Catalogue,
  CreateNovel,
  CreateWork,
  Describe,
  Described,
  Event,
  Events,
  Novel,
  partition,
  Recording,
  Reissue,
  Retitle,
  Seminar,
  Thing,
  Webinar,
  Work,
  Works,
} from "./fixtures/Works.ts";

const names = (types: ReadonlyArray<Type.Any>) => types.map((type) => type.name);

const given = [
  ["w-1", Type.of(Work, { title: "Untitled" })],
  ["b-1", Type.of(Book, { title: "Emma", isbn: "1" })],
  ["n-1", Type.of(Novel, { title: "Persuasion", isbn: "2", genre: "romance" })],
  ["a-1", Type.of(Audiobook, { title: "Emma", isbn: "3", minutes: 900 })],
  ["r-1", Type.of(Recording, { title: "Emma", minutes: 900 })],
] as const;

const withWorks = Testing.repository(Works, { given }).pipe(Layer.provideMerge(Testing.layer));

const run = (id: string, command: Aggregate.CommandOf<typeof Works>) =>
  Transaction.atomically(Aggregate.execute(Works, id, command));

describe("partition", () => {
  it("gives each type the aggregate of the root it descends from", () => {
    expect(names(partition.members(Work))).toEqual([
      "Work",
      "Book",
      "Novel",
      "Recording",
      "Audiobook",
    ]);
    expect(names(partition.members(Event))).toEqual(["Event", "Seminar", "Webinar"]);
  });

  it("places a cross-root type by its assignment, and its subtypes with it", () => {
    expect(Option.map(partition.rootOf(Seminar), (root) => root.name)).toEqual(
      Option.some("Event"),
    );
    expect(Option.map(partition.rootOf(Webinar), (root) => root.name)).toEqual(
      Option.some("Event"),
    );
    expect(partition.rootOf(Thing)).toEqual(Option.none());
  });

  it("rejects a type reaching two roots with no assignment", () => {
    expect(() => Aggregate.partition(Catalogue, { roots: [Work, Event] })).toThrow(
      new DeclarationError({
        type: "Seminar",
        message: "Seminar reaches the roots Work and Event; assign it to one",
      }),
    );
  });

  it("rejects a subtype whose assigned supertypes disagree", () => {
    const Lecture = Type.make("Lecture", { supertypes: [Book, Event] });
    const Hybrid2 = Type.make("Hybrid2", { supertypes: [Seminar, Lecture] });
    const ontology = Ontology.make([...Catalogue.types, Lecture, Hybrid2]);
    expect(() =>
      Aggregate.partition(ontology, {
        roots: [Work, Event],
        assign: { Seminar: Event, Lecture: Work },
      }),
    ).toThrow(/Hybrid2 reaches the roots Work and Event/);
  });

  it("rejects an assignment to a root the type does not descend from", () => {
    expect(() =>
      Aggregate.partition(Catalogue, {
        roots: [Work, Event],
        assign: { Seminar: Event, Novel: Event },
      }),
    ).toThrow(/Novel is assigned to Event but does not descend from it/);
  });

  it("rejects a root inside another root's extent", () => {
    expect(() => Aggregate.partition(Catalogue, { roots: [Work, Book] })).toThrow(
      /the root Book is in Work's extent/,
    );
  });
});

describe("forRoot", () => {
  it("stays rooted when it rejects out-of-range relationships", () => {
    const checked = Relationship.rejectOutOfRange(Catalogue, Work)(Works);
    expect(checked.root).toBe(Works.root);
    expect(checked.members).toEqual(Works.members);
    expect(checked.on(Work)).toHaveProperty("handles");
  });

  it("is named and keyed after its root, and stores only its members", () => {
    expect(Works.name).toBe("Work");
    expect(Works.Repository.key).toBe("effect-domain/Repository/Work");
    const is = Schema.is(Works.state);
    expect(is(Type.of(Novel, { title: "Emma", isbn: "1", genre: "romance" }))).toBe(true);
    expect(is(Type.of(Seminar, { title: "DDD", startsAt: "09:00", speaker: "Eric" }))).toBe(false);
  });

  it("lists a command once, however many types handle it", () => {
    expect(Works.commands.filter((command) => command === Describe)).toEqual([Describe]);
  });

  it("rejects a command declared on a type outside the aggregate", () => {
    // Over an ontology typed only as `Type.Any`, the compiler cannot reject it.
    const types: ReadonlyArray<Type.Any> = Catalogue.types;
    const loose = Aggregate.partition(Ontology.make(types), {
      roots: [Work, Event],
      assign: { Seminar: Event },
    });
    const works = Aggregate.forRoot(Work, { partition: loose, id: Schema.String, events: [] });
    expect(() => works.on(Seminar)).toThrow(/Seminar is not in Work's aggregate/);
  });
});

describe("execute on a rooted aggregate", () => {
  it.effect("inherits a root command down the extent", () =>
    Effect.gen(function* () {
      const executed = yield* run("n-1", new Retitle({ title: "Sanditon" }));
      expect(executed.state).toEqual(
        Type.of(Novel, { title: "Sanditon", isbn: "2", genre: "romance" }),
      );
    }).pipe(Effect.provide(withWorks)),
  );

  it.effect("runs the handler declared nearest the instance type", () =>
    Effect.gen(function* () {
      const by = (id: string) =>
        Effect.map(run(id, new Describe()), ({ events }) =>
          events.map((event) => (Schema.is(Described)(event) ? event.by : event._tag)),
        );
      expect(yield* by("w-1")).toEqual(["Work"]);
      expect(yield* by("b-1")).toEqual(["Book"]);
      expect(yield* by("n-1")).toEqual(["Book"]);
      expect(yield* by("r-1")).toEqual(["Recording"]);
      // A diamond: `Book` and `Recording` are equally near; the first supertype wins.
      expect(yield* by("a-1")).toEqual(["Book"]);
    }).pipe(Effect.provide(withWorks)),
  );

  it.effect("fails CommandNotApplicable outside the declaring type, and writes nothing", () =>
    Effect.gen(function* () {
      const error = yield* run("w-1", new Reissue({ isbn: "9" })).pipe(Effect.flip);
      expect(error).toMatchObject({
        _tag: "CommandNotApplicable",
        aggregate: "Work",
        id: "w-1",
        command: "Reissue",
        type: "Work",
      });
      const reissued = yield* run("n-1", new Reissue({ isbn: "9" }));
      expect(reissued.state.fields).toMatchObject({ isbn: "9" });
      expect(yield* Testing.recorded).toEqual([]);
    }).pipe(Effect.provide(withWorks)),
  );

  it.effect("refines an instance by a command, keeping its id and history", () =>
    Effect.gen(function* () {
      const created = yield* run("w-2", new CreateWork({ title: "Draft" }));
      const refined = yield* run("w-2", new BecomeBook({ isbn: "4" }));
      expect(created.version).toBe(0n);
      expect(refined.version).toBe(1n);
      expect(refined.state).toEqual(Type.of(Book, { title: "Draft", isbn: "4" }));
      const upward = yield* run("w-2", new BecomeBook({ isbn: "5" })).pipe(Effect.flip);
      expect(upward._tag).toBe("InvalidRefinement");
    }).pipe(Effect.provide(withWorks)),
  );

  it.effect("creates an instance of any member type in the one repository", () =>
    Effect.gen(function* () {
      yield* run("n-2", new CreateNovel({ title: "Emma", isbn: "6", genre: "romance" }));
      const described = yield* run("n-2", new Describe());
      expect(described.events).toEqual([new Described({ by: "Book" })]);
      expect(described.version).toBe(1n);
    }).pipe(Effect.provide(withWorks)),
  );

  it.effect("dispatches a cross-root type's commands in the aggregate it is assigned to", () =>
    Effect.gen(function* () {
      const executed = yield* Transaction.atomically(
        Aggregate.execute(Events, "s-1", new Describe()),
      );
      expect(executed.events).toEqual([new Described({ by: "Seminar" })]);
    }).pipe(
      Effect.provide(
        Testing.repository(Events, {
          given: [
            ["s-1", Type.of(Webinar, { title: "DDD", startsAt: "9", speaker: "E", url: "u" })],
          ],
        }).pipe(Layer.provideMerge(Testing.layer)),
      ),
    ),
  );
});
