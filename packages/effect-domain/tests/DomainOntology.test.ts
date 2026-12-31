/** What `DomainOntology` checks when a module loads, and deciding offline. */
import * as Domain from "@alchemy.run/domain";
import type * as AlchemyAggregate from "@alchemy.run/domain/Aggregate";
import { it } from "@effect/vitest";
import * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as Archive from "@thomasfosterau/effect-domain/Archive";
import {
  AggregateNotFound,
  CommandNotApplicable,
} from "@thomasfosterau/effect-domain/DomainErrors";
import * as DomainOntology from "@thomasfosterau/effect-domain/DomainOntology";
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import * as DomainTrait from "@thomasfosterau/effect-domain/DomainTrait";
import { InvalidRefinement } from "@thomasfosterau/effect-domain/Errors";
import * as Ontology from "@thomasfosterau/effect-domain/Ontology";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import * as Transaction from "@thomasfosterau/effect-domain/Transaction";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import { Works } from "./DomainOntology.suite.ts";
import * as Shelf from "./fixtures/Shelf.ts";

class Marked extends Domain.Event("Marked", {}) {}
class Mark extends Domain.Command("Mark", {
  input: { id: Schema.String },
  events: [Marked],
  rejects: [AggregateNotFound, CommandNotApplicable],
}) {}
const Markable = DomainTrait.make("Markable", {
  fields: { marks: Schema.Int },
  commands: [Mark],
  decide: { Mark: () => [new Marked({})] },
  // Reaches past its own fields, which must not be saved (TRAIT-001).
  evolve: {
    Marked: (item) => ({
      ...item,
      fields: { ...item.fields, marks: item.fields.marks + 1, name: "taken" },
    }),
  },
});

const Thing = Type.make("Thing", { fields: { name: Schema.String } });
const Tool = Type.make("Tool", { supertypes: [Thing], traits: [Markable] });
const Hammer = Type.make("Hammer", { supertypes: [Tool] });
const Place = Type.make("Place", { fields: { name: Schema.String } });
const partition = Aggregate.partition(Ontology.make([Thing, Tool, Hammer, Place]), {
  roots: [Thing, Place],
});
const things = DomainOntology.on("Thing", { partition });

type Members = typeof Thing | typeof Tool | typeof Hammer;

/** An aggregate over the things whose `Mark` is decided by `decide`. */
const marking = <const Name extends string>(
  name: Name,
  decide: DomainOntology.Handler<Members, Mark, ReadonlyArray<Marked>, string>,
) =>
  class extends Domain.Aggregate(name, {
    id: Schema.String,
    state: things.state,
    initial: things.initial,
    commands: [Mark],
    keyOf: ({ id }) => id,
    decide: { Mark: decide },
    evolve: { Marked: things.evolved((thing) => thing) },
  }) {};
const mark = () => [new Marked({})];

describe("an aggregate over an ontology is refused when it is declared", () => {
  const declaring = (source: AlchemyAggregate.Any) => () =>
    DomainOntology.aggregate(source, { partition });

  it("with a handler that leaves out a subtype of a type it accepts (AGG-004)", () => {
    expect(declaring(marking("Thing", things.handles(["Thing", "Tool"], mark)))).toThrow(
      "the aggregate Thing: its Mark leaves out Hammer, a subtype of one it accepts",
    );
    const rest = things.handles(["Hammer"], mark);
    expect(
      declaring(marking("Thing", things.handles(["Thing", "Tool"], mark, rest))),
    ).not.toThrow();
  });

  it("with a handler made for another root", () => {
    expect(declaring(marking("Place", things.handles(["Thing", "Tool", "Hammer"], mark)))).toThrow(
      "the aggregate Place: its Mark was made for Thing",
    );
  });

  it("with a command that archives a type without the archive stamp", () => {
    expect(declaring(marking("Thing", things.archives(mark)))).toThrow(
      "its Mark archives, but Thing has no Archive.fields",
    );
  });

  it("without the commands of its types' traits (TRAIT-001)", () => {
    class Rename extends Domain.Command("Rename", {
      input: { id: Schema.String },
      events: [Marked],
      rejects: [],
    }) {}
    class Bare extends Domain.Aggregate("Thing", {
      id: Schema.String,
      state: things.state,
      initial: things.initial,
      commands: [Rename],
      keyOf: ({ id }) => id,
      decide: { Rename: () => [] },
      evolve: { Marked: (state) => state },
    }) {}
    expect(() => DomainOntology.aggregate(Bare, { partition })).toThrow(
      "it leaves out Mark, a command of its types' trait Markable",
    );
  });

  it("with a handler that leaves out a type with its command's trait (TRAIT-001)", () => {
    expect(declaring(marking("Thing", things.handles(["Hammer"], mark)))).toThrow(
      "its Mark leaves out Tool, which includes the trait Markable",
    );
  });

  it("under a name that is not one of the partition's roots", () => {
    expect(declaring(marking("Tool", things.handles(["Hammer"], mark)))).toThrow(
      "Tool is not one of the partition's roots",
    );
  });
});

describe("a trait's fold", () => {
  it("changes only the trait's own fields (TRAIT-001)", () => {
    const { evolve } = things.trait(Markable, ["Tool", "Hammer"]);
    const tool = Type.of(Tool, { name: "saw", marks: 1 });
    const envelope = {
      id: "t",
      stream: "Thing/t",
      seq: 1,
      at: DateTime.makeUnsafe(0),
      commandId: "c",
      correlationId: "c",
    };
    expect(evolve.Marked(Option.some(tool), new Marked({}), envelope)).toEqual(
      Option.some(Type.of(Tool, { name: "saw", marks: 2 })),
    );
  });
});

describe("the kernel's side of an aggregate over an ontology", () => {
  const commit = {
    at: DateTime.makeUnsafe(0),
    actor: Option.some("ada"),
    tenant: Option.some("t-1"),
  };

  it.effect("decides a command offline as the aggregate does, and stamps it (STAMP-001)", () =>
    Effect.gen(function* () {
      const decide = (command: Parameters<typeof send>[0], current = Option.none<State>()) =>
        Aggregate.decide(Works, "w", command, current, commit);
      type State = (typeof Works)["state"]["Type"];
      const send = (command: Shelf.Add | Shelf.Retitle | Shelf.Shelve) => command;

      const added = yield* decide(new Shelf.Add({ id: "w", title: "Emma" }));
      expect(added).toMatchObject({
        state: { type: "Work", fields: { title: "Emma", tenantId: "t-1" } },
        events: [new Shelf.Added({ title: "Emma" })],
      });
      const state = "state" in added ? Option.some(added.state) : Option.none<State>();
      expect(yield* decide(new Shelf.Retitle({ id: "w", title: "Emma" }), state)).toMatchObject({
        _tag: "Unchanged",
      });
      const shelved = yield* decide(new Shelf.Shelve({ id: "w" }), state);
      expect(shelved).toMatchObject({ state: { fields: { archivedAt: Option.some(commit.at) } } });
      expect(
        yield* Effect.flip(decide(new Shelf.Retitle({ id: "none", title: "x" }))),
      ).toMatchObject({ _tag: "AggregateNotFound" });
    }),
  );
});

describe("a hosted aggregate over an ontology", () => {
  class Demoted extends Domain.Event("Demoted", {}) {}
  class Make extends Domain.Command("Make", {
    input: { id: Schema.String },
    events: [Marked],
    rejects: [],
  }) {}
  class Demote extends Domain.Command("Demote", {
    input: { id: Schema.String },
    events: [Demoted],
    rejects: [],
  }) {}
  const Plain = Type.make("Plain", { fields: { ...Archive.fields } });
  const Fancy = Type.make("Fancy", { supertypes: [Plain] });
  const parts = Aggregate.partition(Ontology.make([Plain, Fancy]), { roots: [Plain] });
  const plains = DomainOntology.on("Plain", { partition: parts });
  class PlainAggregate extends Domain.Aggregate("Plain", {
    id: Schema.String,
    state: plains.state,
    initial: plains.initial,
    commands: [Make, Demote],
    keyOf: ({ id }) => id,
    decide: { Make: () => [new Marked({})], Demote: () => [new Demoted({})] },
    evolve: {
      Marked: plains.created(() => ({ type: "Fancy", fields: {} })),
      Demoted: plains.evolved((each) => ({ ...each, type: "Plain" })),
    },
  }) {}
  class Model extends Domain.Model("Plains", { aggregates: [PlainAggregate] }) {}
  const Plains = DomainOntology.aggregate(PlainAggregate, { partition: parts });
  const live = Model.layer(Layer.empty).pipe(
    Layer.provideMerge(DomainPlatform.layer([Plains])),
    Layer.provideMerge(Layer.mergeAll(Testing.repository(Plains), Testing.domainStore)),
    Layer.provideMerge(Testing.layer),
  );
  const defectOf = <A, E>(exit: Exit.Exit<A, E>) =>
    Option.flatMap(Exit.getCause(exit), (cause) => Result.getSuccess(Cause.findDefect(cause)));

  it.effect("dies when an event moves an instance up, or changes one that is missing", () =>
    Effect.gen(function* () {
      const each = yield* PlainAggregate;
      const missing = yield* Effect.exit(each.send(new Demote({ id: "p" })));
      expect(defectOf(missing)).toEqual(
        Option.some("Plain/p recorded events, but none that creates it"),
      );
      yield* each.send(new Make({ id: "p" }));
      const moved = yield* Effect.exit(each.send(new Demote({ id: "p" })));
      expect(Option.exists(defectOf(moved), Schema.is(InvalidRefinement))).toBe(true);
      const kept = yield* Transaction.atomically(
        Plains.Repository.use((repository) => repository.load("p")),
      );
      expect(kept).toMatchObject(Option.some({ version: 0n, state: { type: "Fancy" } }));
    }).pipe(Effect.provide(live)),
  );
});
