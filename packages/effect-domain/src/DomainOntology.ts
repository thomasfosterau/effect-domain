/**
 * An ontology's types as the state of Alchemy Domain aggregates (ADR-0016): an
 * aggregate over a root type holds any instance in its extent, and its handlers
 * name the types they accept. Experimental. It imports Alchemy, an optional
 * peer, so it is a subpath only.
 *
 * @since 0.3.0
 */
import * as AlchemyAggregate from "@alchemy.run/domain/Aggregate";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as Aggregate from "./Aggregate.ts";
import * as Decision from "./Decision.ts";
import { AggregateAlreadyExists, AggregateNotFound, CommandNotApplicable } from "./DomainErrors.ts";
import type * as DomainTrait from "./DomainTrait.ts";
import { DeclarationError } from "./Errors.ts";
import type * as FieldRole from "./FieldRole.ts";
import { decidedBy, keepTraitFields } from "./internal/aggregate/partition.ts";
import * as Members from "./internal/platform/extent.ts";
import { covered, declarationOf, declare } from "./internal/platform/handlers.ts";
import type * as OpenStatement from "./OpenStatement.ts";
import * as Stamp from "./Stamp.ts";
import type * as Trait from "./Trait.ts";
import * as Type from "./Type.ts";

/**
 * The root type named `Name`.
 *
 * @category type-level
 * @since 0.3.0
 */
export type RootNamed<Roots extends Type.Any, Name extends string> = Extract<
  Roots,
  { readonly name: Name }
>;

/**
 * The fields of `T` that are stamped when a command commits, which nothing
 * else sets.
 *
 * @category type-level
 * @since 0.3.0
 */
export type StampedKeys<T extends Type.Any> = {
  [K in keyof T["fields"]]: T["fields"][K] extends FieldRole.Stamped<string> ? K : never;
}[keyof T["fields"]];

/**
 * A new instance as an event makes it: its type, its fields without the
 * stamped ones, and its open statements if it has any. Distributes over a
 * union of types.
 *
 * @category type-level
 * @since 0.3.0
 */
export type Draft<T extends Type.Any> = T extends Type.Any
  ? {
      readonly type: T["name"];
      readonly fields: Omit<Type.FieldsOf<T>, StampedKeys<T>>;
      readonly statements?: OpenStatement.Statements;
    }
  : never;

/**
 * The fields an event gives an instance of `From` to make it a `To`, as
 * `Type.refine` takes them.
 *
 * @category type-level
 * @since 0.3.0
 */
export type Added<From extends Type.Any, To extends Type.Any> = Omit<
  Type.FieldsOf<To>,
  keyof From["fields"] | StampedKeys<To>
> &
  Partial<Omit<Type.FieldsOf<To>, StampedKeys<To>>>;

/**
 * The rejections the commands of an Alchemy aggregate declare.
 *
 * @category type-level
 * @since 0.3.0
 */
export type RejectionOf<A extends AlchemyAggregate.Any> = AlchemyAggregate.InstanceOf<
  A["definition"]["commands"][number]["rejects"][number]
>;

/** The members named by `Names`. */
type Named<Members extends Type.Any, Names extends string> = Extract<
  Members,
  { readonly name: Names }
>;

/** The names of the members that include the trait `T`. */
type Including<Members extends Type.Any, T> = Members extends Type.Any
  ? [T] extends [Members["traits"][number]]
    ? Members["name"]
    : never
  : never;

/** What a handler that accepts only `Covered` refuses the other members with. */
type Uncovered<Members extends Type.Any, Covered extends string> = [
  Exclude<Members["name"], Covered>,
] extends [never]
  ? never
  : CommandNotApplicable;

/**
 * A handler for one command of an aggregate over `Members`, for its `decide`.
 * `Covered` names the types it accepts.
 *
 * @category models
 * @since 0.3.0
 */
export interface Handler<Members extends Type.Any, Command, Decided, Covered extends string> {
  (
    state: Option.Option<Type.Instance<Members>>,
    command: Command,
    context: AlchemyAggregate.DecideContext<string>,
  ): Decided | AggregateNotFound | Uncovered<Members, Covered>;
  /** Type-level markers; never present at runtime. */
  readonly "~decided"?: Decided;
  readonly "~covered"?: Covered;
}

/**
 * Folds one event into an instance of an aggregate over `Members`, for its
 * `evolve`.
 *
 * @category models
 * @since 0.3.0
 */
export type Fold<Members extends Type.Any, Event> = (
  state: Option.Option<Type.Instance<Members>>,
  event: Event,
  envelope: AlchemyAggregate.Envelope,
) => Option.Option<Type.Instance<Members>>;

/**
 * What a `Domain.Aggregate` over a root type is declared with. Its helpers are
 * total: each refuses an instance that is missing, taken or of another type
 * with a rejection, which the command lists in `rejects`.
 *
 * @category models
 * @since 0.3.0
 */
export interface Extent<Members extends Type.Any> {
  /** An instance of any member, for an event that carries one whole. */
  readonly instance: Schema.Codec<Type.Instance<Members>, unknown>;
  /** The aggregate's `state`: `none` until an event creates the instance. */
  readonly state: Schema.Option<Schema.Codec<Type.Instance<Members>, unknown>>;
  readonly initial: Option.Option<Type.Instance<Members>>;

  /** Decides a command that creates an instance; a taken id is `AggregateAlreadyExists`. */
  creates<Command, Decided>(
    decide: (command: Command, context: AlchemyAggregate.DecideContext<string>) => Decided,
  ): (
    state: Option.Option<Type.Instance<Members>>,
    command: Command,
    context: AlchemyAggregate.DecideContext<string>,
  ) => Decided | AggregateAlreadyExists;

  /**
   * Decides a command for the instances of `types`, each named: a type and all
   * its subtypes, which {@link aggregate} checks. `otherwise`, a handler for
   * other types, decides for the rest, as a supertype's handler does for a
   * subtype that has none of its own. A missing instance is
   * `AggregateNotFound`, and one that no handler accepts `CommandNotApplicable`.
   */
  handles<
    const Types extends ReadonlyArray<Members["name"]>,
    Command,
    Decided,
    Others = never,
    Rest extends string = never,
  >(
    types: Types,
    decide: (
      instance: Type.Instance<Named<Members, Types[number]>>,
      command: Command,
      context: AlchemyAggregate.DecideContext<string>,
    ) => Decided,
    otherwise?: Handler<Members, Command, Others, Rest>,
  ): Handler<Members, Command, Decided | Others, Types[number] | Rest>;

  /**
   * Decides a command that archives an instance of types with `Archive.fields`, recording what `events`
   * returns, or nothing when it is archived already (`ARCHIVE-001`). Fold its
   * event with {@link Extent.archived}.
   */
  archives<Command, Decided>(
    events: (command: Command) => ReadonlyArray<Decided>,
  ): Handler<Members, Command, ReadonlyArray<Decided>, Members["name"]>;

  /** The reverse of {@link Extent.archives}; fold its event with {@link Extent.restored}. */
  restores<Command, Decided>(
    events: (command: Command) => ReadonlyArray<Decided>,
  ): Handler<Members, Command, ReadonlyArray<Decided>, Members["name"]>;

  /**
   * Folds an event that creates an instance. The stamped fields are left out:
   * `DomainPlatform` fills them at commit (`STAMP-001`), and until then they
   * hold the event's time, no actor and an empty tenant.
   */
  created<Event>(
    make: (event: Event, envelope: AlchemyAggregate.Envelope) => Draft<Members>,
  ): Fold<Members, Event>;

  /** Folds an event that changes an instance and keeps its type. */
  evolved<Event>(
    change: (
      instance: Type.Instance<Members>,
      event: Event,
      envelope: AlchemyAggregate.Envelope,
    ) => Type.Instance<Members>,
  ): Fold<Members, Event>;

  /**
   * Folds an event that refines an instance of one of `from` to its subtype
   * `to`, giving it the fields `add` returns (`TYPE-001`). An instance of
   * another type is left as it is. Run `Type.refine` in `decide` to refuse
   * fields that `to` does not allow.
   */
  refined<const From extends ReadonlyArray<Members["name"]>, To extends Members["name"], Event>(
    from: From,
    to: To,
    add: (
      instance: Type.Instance<Named<Members, From[number]>>,
      event: Event,
      envelope: AlchemyAggregate.Envelope,
    ) => Added<Named<Members, From[number]>, Named<Members, To>>,
  ): Fold<Members, Event>;

  /** Folds an event that archives an instance, at the event's time. */
  readonly archived: Fold<Members, unknown>;
  /** Folds an event that restores an archived instance. */
  readonly restored: Fold<Members, unknown>;

  /**
   * The `decide` and `evolve` of `trait`, for `types`, the members that include
   * it, each named as in {@link Extent.handles}, to spread into the aggregate's. An entry of the aggregate's own after them
   * replaces the trait's, and can pass it as `otherwise`. Whatever a trait's
   * `evolve` returns, only the trait's fields and the open statements change
   * (`TRAIT-001`).
   */
  trait<T extends DomainTrait.Any>(
    trait: T,
    types: ReadonlyArray<Including<Members, T>>,
  ): Joined<Members, T>;
}

/**
 * A trait's handlers and folds, for the members of an aggregate that include it.
 *
 * @category models
 * @since 0.3.0
 */
export type Joined<Members extends Type.Any, T> =
  T extends DomainTrait.DomainTrait<infer _Name, infer Fields, infer Commands, infer _Computed>
    ? {
        readonly decide: {
          readonly [Tag in Commands[number]["tag"]]: Handler<
            Members,
            AlchemyAggregate.InstanceOf<DomainTrait.Tagged<Commands[number], Tag>>,
            ReturnType<DomainTrait.Decide<Fields, Commands>[Tag]>,
            Including<Members, T>
          >;
        };
        readonly evolve: {
          readonly [Tag in DomainTrait.EventsOf<Commands>["tag"]]: Fold<
            Members,
            AlchemyAggregate.InstanceOf<DomainTrait.Tagged<DomainTrait.EventsOf<Commands>, Tag>>
          >;
        };
      }
    : never;

type AnyInstance = Type.Instance<Type.Any>;
type AnyState = Option.Option<AnyInstance>;
type AnyContext = AlchemyAggregate.DecideContext<string>;
type AnyCommand = Aggregate.Tagged;
/** An {@link Extent} with its types erased. */
type AnyExtent = Record.ReadonlyRecord<keyof Extent<Type.Any>, object>;
/** Returns events, a rejection, or an Effect of either. */
type AnyHandler = (state: AnyState, command: AnyCommand, context: AnyContext) => object;
type AnyTrait = {
  readonly fields: Schema.Struct.Fields;
  readonly decide: Record.ReadonlyRecord<
    string,
    (instance: AnyInstance, command: AnyCommand, context: AnyContext) => object
  >;
  readonly evolve: Record.ReadonlyRecord<
    string,
    (
      instance: AnyInstance,
      event: unknown,
      envelope: AlchemyAggregate.Envelope,
    ) => Trait.Including<Schema.Struct.Fields>
  >;
};

/** The archive stamp, under the name `Archive.fields` gives it, which {@link aggregate} checks. */
const stampOf = ({ fields }: AnyInstance): Option.Option<unknown> =>
  // SAFETY: `aggregate` refuses a handler that archives a type without this field.
  (fields as { readonly archivedAt: Option.Option<unknown> }).archivedAt;

const isArchived = (instance: AnyInstance): boolean => Option.isSome(stampOf(instance));

const archivedAt = (instance: AnyInstance, at: Option.Option<DateTime.Utc>): AnyInstance => ({
  ...instance,
  fields: { ...instance.fields, archivedAt: at },
});

/** The handler for the types `accepts` holds for; `otherwise` decides for the rest. */
const handlerOf =
  (
    aggregate: string,
    accepts: (type: string) => boolean,
    decide: (instance: AnyInstance, command: AnyCommand, context: AnyContext) => object,
    otherwise?: AnyHandler,
  ): AnyHandler =>
  (state, command, context) =>
    Option.isNone(state)
      ? new AggregateNotFound({ aggregate, id: context.id })
      : accepts(state.value.type)
        ? decide(state.value, command, context)
        : otherwise !== undefined
          ? otherwise(state, command, context)
          : new CommandNotApplicable({
              aggregate,
              id: context.id,
              command: command._tag,
              type: state.value.type,
            });

/**
 * What a `Domain.Aggregate` on the root type named `root` is declared with: its
 * `state` and `initial`, and helpers that make its `decide` and `evolve`. The
 * aggregate takes the root's name. Give {@link aggregate} the finished class,
 * which checks its handlers against the ontology.
 *
 * A handler names each type it accepts, so that Alchemy's prover, which reads a
 * handler's source, can read it.
 *
 * @example
 * ```ts
 * import * as Domain from "@alchemy.run/domain"
 * import { Aggregate, Ontology, Type } from "@thomasfosterau/effect-domain"
 * import { AggregateAlreadyExists, AggregateNotFound } from "@thomasfosterau/effect-domain/DomainErrors"
 * import * as DomainOntology from "@thomasfosterau/effect-domain/DomainOntology"
 * import * as DateTime from "effect/DateTime"
 * import * as Option from "effect/Option"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Work = Type.make("Work", { fields: { title: Schema.String } })
 * const Book = Type.make("Book", { supertypes: [Work], fields: { isbn: Schema.String } })
 * const partition = Aggregate.partition(Ontology.make([Work, Book]), { roots: [Work] })
 * const works = DomainOntology.on("Work", { partition })
 *
 * class Added extends Domain.Event("Added", { title: Schema.String }) {}
 * class Retitled extends Domain.Event("Retitled", { title: Schema.String }) {}
 * class Add extends Domain.Command("Add", {
 *   input: { id: Schema.String, title: Schema.String },
 *   events: [Added],
 *   rejects: [AggregateAlreadyExists],
 * }) {}
 * class Retitle extends Domain.Command("Retitle", {
 *   input: { id: Schema.String, title: Schema.String },
 *   events: [Retitled],
 *   rejects: [AggregateNotFound],
 * }) {}
 *
 * class WorkAggregate extends Domain.Aggregate("Work", {
 *   id: Schema.String,
 *   state: works.state,
 *   initial: works.initial,
 *   commands: [Add, Retitle],
 *   keyOf: ({ id }) => id,
 *   decide: {
 *     Add: works.creates(({ title }) => [new Added({ title })]),
 *     Retitle: works.handles(["Work", "Book"], (_, { title }) => [new Retitled({ title })]),
 *   },
 *   evolve: {
 *     Added: works.created(({ title }) => ({ type: "Work", fields: { title } })),
 *     Retitled: works.evolved((work, { title }) => Type.patch(work, { title })),
 *   },
 * }) {}
 *
 * const Works = DomainOntology.aggregate(WorkAggregate, { partition })
 * deepStrictEqual(Works.members.map((type) => type.name), ["Work", "Book"])
 *
 * const added = WorkAggregate.predict(Option.none(), new Add({ id: "w-1", title: "Emma" }), {
 *   now: DateTime.makeUnsafe(0),
 * })
 * deepStrictEqual(added._tag === "Accepted" && added.state, Option.some(Type.of(Work, { title: "Emma" })))
 * ```
 *
 * @category constructors
 * @since 0.3.0
 */
export function on<
  Types extends Type.Any,
  Roots extends Types,
  Assign,
  const Name extends Roots["name"],
>(
  root: Name,
  options: { readonly partition: Aggregate.Partition<Types, Roots, Assign> },
): Extent<Aggregate.MembersOf<Types, RootNamed<Roots, Name>, Assign>>;
// Written for Alchemy's prover, which reads it: no `Match`, `Option.match` or
// `typeof`. What it can't read is in `internal/platform/extent.ts`, whose exported
// functions it takes to be pure and does not look inside.
export function on(root: string, options: { readonly partition: Members.AnyPartition }): AnyExtent {
  const { partition } = options;
  const instance = Members.instanceOf(partition, root);
  const all = Members.namesOf(partition, root);
  const evolved =
    (
      change: (
        instance: AnyInstance,
        event: unknown,
        envelope: AlchemyAggregate.Envelope,
      ) => AnyInstance,
    ) =>
    (state: AnyState, event: unknown, envelope: AlchemyAggregate.Envelope): AnyState =>
      Option.isNone(state) ? state : Option.some(change(state.value, event, envelope));
  const handles = (
    types: ReadonlyArray<string>,
    decide: (instance: AnyInstance, command: AnyCommand, context: AnyContext) => object,
    otherwise?: AnyHandler,
  ) => {
    const handler = handlerOf(root, (type) => types.includes(type), decide, otherwise);
    declare(handler, root, types, "keep", otherwise);
    return handler;
  };

  return {
    instance,
    state: Schema.Option(instance),
    initial: Option.none(),
    creates:
      (decide: (command: AnyCommand, context: AnyContext) => object) =>
      (state: AnyState, command: AnyCommand, context: AnyContext) =>
        Option.isSome(state)
          ? new AggregateAlreadyExists({ aggregate: root, id: context.id })
          : decide(command, context),
    handles,
    archives: (events: (command: AnyCommand) => ReadonlyArray<unknown>) => {
      const handler = handlerOf(
        root,
        () => true,
        (each, command) => (isArchived(each) ? [] : events(command)),
      );
      declare(handler, root, all, "archive");
      return handler;
    },
    restores: (events: (command: AnyCommand) => ReadonlyArray<unknown>) => {
      const handler = handlerOf(
        root,
        () => true,
        (each, command) => (isArchived(each) ? events(command) : []),
      );
      declare(handler, root, all, "restore");
      return handler;
    },
    created:
      (make: (event: unknown, envelope: AlchemyAggregate.Envelope) => Members.AnyDraft) =>
      (_state: AnyState, event: unknown, envelope: AlchemyAggregate.Envelope): AnyState =>
        Option.some(Members.created(partition, make(event, envelope), envelope.at)),
    evolved,
    refined: (
      from: ReadonlyArray<string>,
      to: string,
      add: (
        instance: AnyInstance,
        event: unknown,
        envelope: AlchemyAggregate.Envelope,
      ) => FieldRole.Values,
    ) =>
      evolved((each, event, envelope) =>
        from.includes(each.type)
          ? Members.refined(partition, each, to, add(each, event, envelope), envelope.at)
          : each,
      ),
    archived: evolved((each, _, { at }) => archivedAt(each, Option.some(at))),
    restored: evolved((each) => archivedAt(each, Option.none())),
    trait: (trait: DomainTrait.Any & AnyTrait, types: ReadonlyArray<string>) => ({
      decide: Record.map(trait.decide, (decide) => handles(types, decide)),
      evolve: Record.map(trait.evolve, (evolve) =>
        evolved((each, event, envelope) =>
          keepTraitFields(trait, each, evolve(each, event, envelope)),
        ),
      ),
    }),
  };
}

/** The problems of an Alchemy aggregate over the types `members`, in the order found. */
const problemsOf = (
  { aggregateName, definition }: AlchemyAggregate.Any,
  members: ReadonlyArray<Type.Any>,
): ReadonlyArray<string> => {
  const names = Array.map(members, ({ name }) => name);
  const traits = Array.dedupe(Array.flatMap(members, (member) => member.traits));
  return [
    ...Array.flatMap(Record.toEntries(definition.decide), ([command, handler]) =>
      Option.match(declarationOf(handler), {
        onNone: () => [],
        onSome: (declared) => {
          const accepted = covered(declared);
          const unknown = Array.difference(accepted, names);
          const missed = Array.filter(
            members,
            ({ name, ancestors }) =>
              !Array.contains(accepted, name) &&
              Array.isReadonlyArrayNonEmpty(Array.intersection(ancestors, accepted)),
          );
          return [
            ...(declared.root === aggregateName
              ? []
              : [`its ${command} was made for ${declared.root}`]),
            ...Array.map(unknown, (name) => `its ${command} accepts ${name}, which is not in it`),
            ...Array.map(
              missed,
              ({ name }) =>
                `its ${command} leaves out ${name}, a subtype of one it accepts; name it, or refuse it in a handler of its own`,
            ),
            ...(declared.archiving === "keep"
              ? []
              : Array.map(
                  Array.filter(
                    members,
                    (type) => !Array.contains(Stamp.fieldsOf(type, "archivedAt"), "archivedAt"),
                  ),
                  ({ name }) => `its ${command} archives, but ${name} has no Archive.fields`,
                )),
          ];
        },
      }),
    ),
    ...Array.flatMap(traits, (trait: Trait.Any & Partial<DomainTrait.Any>) => {
      const including = Array.map(
        Array.filter(members, (member) => Array.contains(member.traits, trait)),
        ({ name }) => name,
      );
      return Array.flatMap(trait.commands ?? [], (command) =>
        Array.contains(definition.commands, command)
          ? Array.map(
              Array.difference(
                including,
                Option.match(
                  Option.flatMap(Record.get(definition.decide, command.tag), declarationOf),
                  { onNone: () => including, onSome: covered },
                ),
              ),
              (name) =>
                `its ${command.tag} leaves out ${name}, which includes the trait ${trait.name}`,
            )
          : [`it leaves out ${command.tag}, a command of its types' trait ${trait.name}`],
      );
    }),
  ];
};

/** Decides a command as the Alchemy aggregate does, for a caller of the kernel's `decide`. */
const predicts = (source: AlchemyAggregate.Any) => (command: Aggregate.Tagged, current: AnyState) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const outcome = AlchemyAggregate.predict(source, current, command, { now });
    if (Predicate.isTagged(outcome, "Rejected")) {
      return yield* Effect.fail(outcome.rejection);
    }
    if (Predicate.isTagged(outcome, "Unpredictable")) {
      return yield* Effect.die(Cause.squash(outcome.cause));
    }

    // SAFETY: the aggregate's state is the `Option` of an instance that `on` gives it.
    const next = outcome.state as AnyState;
    return Option.isNone(next) || Array.isReadonlyArrayEmpty(outcome.events)
      ? Decision.unchanged
      : Decision.accept(next.value, outcome.events);
  });

/**
 * The kernel's side of an Alchemy aggregate declared with {@link on}: its
 * instances, with their types, stamps and commands. Give it to a repository, so
 * that the state lives in a table you define, to `DomainPlatform.layer`, and to
 * whatever takes a rooted aggregate, such as an adapter. Chain `.onConstraint`,
 * or `Relationship.rejectOutOfRange`, for the constraints its table enforces.
 *
 * It decides each command as the Alchemy aggregate does, so `Aggregate.decide`
 * runs one offline. Send commands through the Alchemy aggregate's client, not
 * `Aggregate.send`: that feeds no view and triggers no policy.
 *
 * Throws `DeclarationError` when the aggregate is not named after one of the
 * partition's roots, when a handler accepts a type but not one of its subtypes
 * in the aggregate (`AGG-004`), when a trait's commands are left out
 * (`TRAIT-001`), or when a command archives a type without `Archive.fields`.
 *
 * `stored` decodes an instance stored in an older shape, as in
 * `Aggregate.forRoot`.
 *
 * @category constructors
 * @since 0.3.0
 */
export function aggregate<
  A extends AlchemyAggregate.Any,
  Types extends Type.Any,
  Roots extends Types,
  Assign,
>(
  source: A,
  options: {
    readonly partition: Aggregate.Partition<Types, Roots, Assign>;
    readonly stored?: Schema.Codec<
      Type.Instance<Aggregate.MembersOf<Types, RootNamed<Roots, A["aggregateName"]>, Assign>>,
      unknown
    >;
  },
): Aggregate.Rooted<
  RootNamed<Roots, A["aggregateName"]>,
  Aggregate.MembersOf<Types, RootNamed<Roots, A["aggregateName"]>, Assign>,
  AlchemyAggregate.IdOf<A>,
  Extract<AlchemyAggregate.EventOf<A>, Aggregate.Tagged>,
  Extract<AlchemyAggregate.CommandOf<A>, Aggregate.Tagged>,
  RejectionOf<A>
>;
export function aggregate(
  source: AlchemyAggregate.Any,
  options: {
    readonly partition: Members.AnyPartition;
    readonly stored?: Schema.Codec<AnyInstance, unknown>;
  },
): object {
  const { aggregateName, definition } = source;
  const { partition, ...rest } = options;
  const root = Members.rootOf(partition, aggregateName);
  const problem = Array.head(problemsOf(source, partition.members(root)));
  if (Option.isSome(problem)) {
    throw new DeclarationError({
      type: aggregateName,
      message: `the aggregate ${aggregateName}: ${problem.value}`,
    });
  }
  const { commands, decide, events, id } = definition;
  const archiving = Record.getSomes(
    Record.map(decide, (handler) =>
      Option.map(declarationOf(handler), (declared) => declared.archiving),
    ),
  );
  return decidedBy(
    root,
    {
      ...rest,
      partition,
      // SAFETY: Alchemy refuses an id schema that needs services, and types an event's
      // class, a codec of its instances, with them erased.
      id: id as Schema.Codec<string>,
      // SAFETY: as above.
      events: events as unknown as ReadonlyArray<Aggregate.MessageSchema<Aggregate.Tagged>>,
    },
    commands,
    predicts(source),
    ({ _tag }) => Option.getOrElse(Record.get(archiving, _tag), () => "keep" as const),
  );
}
