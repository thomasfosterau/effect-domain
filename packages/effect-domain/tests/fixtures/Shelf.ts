/**
 * An ontology as an Alchemy Domain aggregate: a tenant's works, which are
 * refined, starred, archived and taken back. Each part of `DomainOntology` is
 * used once.
 */
import * as Domain from "@alchemy.run/domain";
import * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as Archive from "@thomasfosterau/effect-domain/Archive";
import * as Audit from "@thomasfosterau/effect-domain/Audit";
import * as DomainErrors from "@thomasfosterau/effect-domain/DomainErrors";
import * as DomainOntology from "@thomasfosterau/effect-domain/DomainOntology";
import * as DomainTrait from "@thomasfosterau/effect-domain/DomainTrait";
import * as Ontology from "@thomasfosterau/effect-domain/Ontology";
import * as Tenancy from "@thomasfosterau/effect-domain/Tenancy";
import * as Type from "@thomasfosterau/effect-domain/Type";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const input = { id: Schema.String };
const {
  AggregateAlreadyExists,
  AggregateNotFound,
  CommandNotApplicable,
  CrossTenantAccess,
  InstanceArchived,
  StaleVersion,
} = DomainErrors;

class Starred extends Domain.Event("Starred", {}) {}
export class Star extends Domain.Command("Star", {
  input,
  events: [Starred],
  rejects: [AggregateNotFound, CommandNotApplicable, CrossTenantAccess, InstanceArchived],
}) {}
export const Starrable = DomainTrait.make("Starrable", {
  fields: { stars: Schema.Int },
  commands: [Star],
  decide: { Star: () => [new Starred({})] },
  evolve: { Starred: (item) => Type.patch(item, { stars: item.fields.stars + 1 }) },
});

export const Work = Type.make("Work", {
  fields: { title: Schema.String, ...Tenancy.fields, ...Audit.fields, ...Archive.fields },
});
export const Book = Type.make("Book", {
  supertypes: [Work],
  fields: { isbn: Schema.String },
  traits: [Starrable],
});
export const partition = Aggregate.partition(Ontology.make([Work, Book]), { roots: [Work] });
const works = DomainOntology.on("Work", { partition });

export class Added extends Domain.Event("Added", { title: Schema.String }) {}
class Retitled extends Domain.Event("Retitled", { title: Schema.String }) {}
class Published extends Domain.Event("Published", { isbn: Schema.String }) {}
class Shelved extends Domain.Event("Shelved", {}) {}
class Unshelved extends Domain.Event("Unshelved", {}) {}
/** What a revert records: the whole instance, as it is again. */
export class Reverted extends Domain.Event("Reverted", { work: works.instance }) {}

export class Add extends Domain.Command("Add", {
  input: { ...input, title: Schema.String },
  events: [Added],
  rejects: [AggregateAlreadyExists, CrossTenantAccess],
}) {}
export class Retitle extends Domain.Command("Retitle", {
  input: { ...input, title: Schema.String },
  events: [Retitled],
  rejects: [AggregateNotFound, CrossTenantAccess, InstanceArchived],
  reply: { title: Schema.String, by: Schema.Option(Schema.String) },
}) {}
/** Declares the rejection a stale version becomes, and none of the platform's others. */
export class Publish extends Domain.Command("Publish", {
  input: { ...input, isbn: Schema.String },
  events: [Published],
  rejects: [AggregateNotFound, CommandNotApplicable, StaleVersion],
}) {}
export class Shelve extends Domain.Command("Shelve", {
  input,
  events: [Shelved],
  rejects: [AggregateNotFound],
}) {}
export class Unshelve extends Domain.Command("Unshelve", {
  input,
  events: [Unshelved],
  rejects: [AggregateNotFound],
}) {}
/** Gives two works each other's title. */
export class Swap extends Domain.Command("Swap", {
  input: { one: Schema.String, other: Schema.String },
  events: [Retitled],
  rejects: [AggregateNotFound, CrossTenantAccess, InstanceArchived],
}) {}

export class WorkAggregate extends Domain.Aggregate("Work", {
  id: Schema.String,
  state: works.state,
  initial: works.initial,
  /** Read from the stamps, which only the state that is saved has. */
  invariants: {
    HasATenantAndAnAuthor: Option.match({
      onNone: () => true,
      onSome: ({ fields }) => fields.title !== "anonymous" || Option.isSome(fields.createdBy),
    }),
  },
  commands: [Add, Retitle, Publish, Shelve, Unshelve, Star],
  events: [Reverted],
  keyOf: ({ id }) => id,
  decide: {
    ...works.trait(Starrable, ["Book"]).decide,
    Add: works.creates(({ title }) => [new Added({ title })]),
    Retitle: works.handles(["Work", "Book"], ({ fields }, { title }) =>
      fields.title === title ? [] : [new Retitled({ title })],
    ),
    Publish: works.handles(
      ["Work"],
      (_, { isbn }) => [new Published({ isbn })],
      works.handles(
        ["Book"],
        (_, command, { id }) =>
          new CommandNotApplicable({ aggregate: "Work", id, command: command._tag, type: "Book" }),
      ),
    ),
    Shelve: works.archives(() => [new Shelved({})]),
    Unshelve: works.restores(() => [new Unshelved({})]),
  },
  evolve: {
    ...works.trait(Starrable, ["Book"]).evolve,
    Added: works.created(({ title }) => ({ type: "Work", fields: { title } })),
    Retitled: works.evolved((work, { title }) => Type.patch(work, { title })),
    Published: works.refined(["Work"], "Book", (_, { isbn }) => ({ isbn, stars: 0 })),
    Shelved: works.archived,
    Unshelved: works.restored,
    Reverted: works.evolved((_, { work }) => work),
  },
  reply: {
    Retitle: Option.match({
      onNone: () => ({ title: "", by: Option.none() }),
      onSome: ({ fields }) => ({ title: fields.title, by: fields.updatedBy }),
    }),
  },
}) {}

export class Swaps extends Domain.Decision(Swap, {
  reads: { one: WorkAggregate, other: WorkAggregate },
  keyOf: ({ one, other }) => ({ one, other }),
  decide: ({ one, other }) => {
    const [first, second] = [one.state, other.state];
    return Option.isNone(first) || Option.isNone(second)
      ? new AggregateNotFound({
          aggregate: "Work",
          id: Option.isNone(first) ? one.id : other.id,
        })
      : [
          one.record(new Retitled({ title: second.value.fields.title })),
          other.record(new Retitled({ title: first.value.fields.title })),
        ];
  },
}) {}

/** How often each work's title changed, reverts included. */
export class Titles extends Domain.View("Titles", {
  from: [WorkAggregate],
  key: WorkAggregate,
  state: Schema.Struct({ titles: Schema.Array(Schema.String) }),
  initial: { titles: [] },
  evolve: {
    Added: ({ titles }, { title }) => ({ titles: [...titles, title] }),
    Retitled: ({ titles }, { title }) => ({ titles: [...titles, title] }),
    Reverted: ({ titles }, { work }) => ({ titles: [...titles, work.fields.title] }),
  },
}) {}

/** Stars a work when it is published. */
class Launch extends Domain.Policy("Launch", { from: WorkAggregate, on: [Published] }) {}
export const LaunchLive = Launch.toLayer(
  Effect.gen(function* () {
    const each = yield* WorkAggregate;

    return Effect.fn(function* ({ source }) {
      return yield* Effect.orDie(each.send(new Star({ id: source.id })));
    });
  }),
);

export class Shelf extends Domain.Model("Shelf", {
  aggregates: [WorkAggregate],
  decisions: [Swaps],
  views: [Titles],
  policies: [Launch],
}) {}
