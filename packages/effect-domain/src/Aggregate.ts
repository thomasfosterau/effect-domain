/**
 * An aggregate: one consistency unit of the domain, with an id, a state and
 * the commands that change it. Handlers are pure Effects with no
 * requirements, so the same `decide` runs offline against a client replica
 * and again on the server against the database. An aggregate declared on a
 * root type ({@link forRoot}) covers that type's extent: its commands are
 * declared on types and inherited down it, the nearest handler winning.
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as Decision from "./Decision.ts";
import { CommandNotApplicable, type ConstraintViolated } from "./Errors.ts";
import type * as History from "./History.ts";
import type * as Ontology from "./Ontology.ts";
import type * as Repository from "./Repository.ts";
import type * as Stamp from "./Stamp.ts";
import * as Type from "./Type.ts";
import { build, type Handler, historyKey, repositoryKey } from "./internal/aggregate/definition.ts";
import * as Sending from "./internal/aggregate/send.ts";
import * as Partitioning from "./internal/aggregate/partition.ts";
import type { InExtent } from "./internal/aggregate/partition.ts";

/**
 * Every command and event is a tagged value, typically a `Schema.TaggedClass`
 * instance.
 *
 * @category models
 * @since 0.1.0
 */
export interface Tagged {
  readonly _tag: string;
}

/**
 * A schema for a tagged message (a command or an event), typically a
 * `Schema.TaggedClass`.
 *
 * @category models
 * @since 0.1.0
 */
export type MessageSchema<T extends Tagged> = Schema.Codec<T, unknown>;

/**
 * What every handler receives beside the command.
 *
 * @category models
 * @since 0.2.2
 */
export interface DecideContext<out Id> {
  readonly id: Id;
}

/**
 * The former name of {@link DecideContext}.
 *
 * @deprecated Use `DecideContext`.
 * @category models
 * @since 0.1.0
 */
export type HandlerContext<Id> = DecideContext<Id>;

/**
 * What a constraint rejection receives beside the violation: the instance and
 * the state whose save broke the constraint.
 *
 * @category models
 * @since 0.1.0
 */
export interface ConstraintContext<out Id, out State> {
  readonly id: Id;
  readonly state: State;
}

/**
 * Builds an aggregate's own rejection from a constraint violation.
 *
 * @category models
 * @since 0.1.0
 */
export type ConstraintRejection<in Id, in State, out Rejection> = (
  violation: ConstraintViolated,
  context: ConstraintContext<Id, State>,
) => Rejection;

/**
 * The cross-cutting concerns of a rooted aggregate's instances, read from
 * their types' stamped fields: the tenant an instance belongs to, whether it
 * is archived, and its next state with the commit's stamps filled.
 *
 * @category models
 * @since 0.1.0
 */
export interface Concerns<in out State> {
  /** The instance's tenant; `none` when its type is not tenant-scoped. */
  readonly tenantOf: (state: State) => Option.Option<unknown>;
  readonly isArchived: (state: State) => boolean;
  /**
   * What a command does to the archive stamp, where the aggregate has its own
   * commands for that. By default, `Archive.Archive` and `Archive.Restore` do.
   *
   * @since 0.3.0
   */
  readonly archiving?: (command: Tagged) => Stamp.Commit["archiving"];
  /** `next` stamped for `commit`; `none` when a tenant-scoped create has no tenant. */
  readonly stamp: (
    next: State,
    previous: Option.Option<State>,
    commit: Stamp.Commit,
  ) => Option.Option<State>;
}

/**
 * An aggregate definition. Build one with {@link make}, then register each
 * command with {@link Aggregate.creates} or {@link Aggregate.handles}; each
 * call returns a new definition with the command and its rejections added to
 * the types.
 *
 * @category models
 * @since 0.1.0
 */
export interface Aggregate<
  in out Name extends string,
  in out Id,
  in out State,
  in out Event extends Tagged,
  out Command extends Tagged,
  out Rejection,
> {
  readonly name: Name;
  readonly id: Schema.Codec<Id, string>;
  readonly state: Schema.Codec<State, unknown>;
  /**
   * How a repository decodes a stored instance: `state`, unless the
   * aggregate declared an upgrade from older stored shapes (see
   * {@link make}). Repositories write with `state` and read with this.
   */
  readonly stored: Schema.Codec<State, unknown>;
  readonly events: ReadonlyArray<MessageSchema<Event>>;
  /** Each command it handles, once even when several of its types override the handler. */
  readonly commands: ReadonlyArray<Schema.Top>;
  /**
   * The context key of this aggregate's repository. Provide it with
   * `Layer.succeed(Aggregate.Repository, repository)` or an adapter's builder.
   */
  readonly Repository: Context.Service<Repository.For<Name>, Repository.Repository<Id, State>>;
  /**
   * The context key of this aggregate's history, which {@link revert} reads.
   * Only a backend that keeps every version provides it.
   */
  readonly History: Context.Service<History.For<Name>, History.History<Id, State>>;
  /** The registered handlers; see {@link send} for which one runs. */
  readonly handlers: ReadonlyArray<Handler<Id, State, Event, Rejection>>;
  /**
   * The instance type of a stored state, for an aggregate declared on a root
   * type; `none` for one declared on a plain state schema.
   */
  readonly instanceType: Option.Option<(state: State) => Type.Any>;
  /**
   * Tenancy, audit stamps and archiving, for an aggregate declared on a root
   * type; `none` for one declared on a plain state schema.
   */
  readonly concerns: Option.Option<Concerns<State>>;
  /** The declared constraint rejections, by constraint name. */
  readonly constraints: Record.ReadonlyRecord<string, ConstraintRejection<Id, State, Rejection>>;

  /**
   * Register a command that creates an instance. It fails
   * `AggregateAlreadyExists` when the id is taken.
   */
  creates<C extends Tagged, R = never>(
    command: MessageSchema<C>,
    decide: (
      command: C,
      context: DecideContext<Id>,
    ) => Effect.Effect<Decision.Accepted<State, Event>, R>,
  ): Aggregate<Name, Id, State, Event, Command | C, Rejection | R>;

  /**
   * Register a command on an existing instance. It fails `AggregateNotFound`
   * when there is none.
   */
  handles<C extends Tagged, R = never>(
    command: MessageSchema<C>,
    decide: (
      state: State,
      command: C,
      context: DecideContext<Id>,
    ) => Effect.Effect<Decision.Decision<State, Event>, R>,
  ): Aggregate<Name, Id, State, Event, Command | C, Rejection | R>;

  /**
   * Declare the rejection for a database constraint, named as the backend
   * reports it. When a save fails `ConstraintViolated` for `constraint`,
   * `send` fails with what `reject` builds instead; a violation of an
   * undeclared constraint is a defect. A later declaration for the same
   * constraint replaces an earlier one.
   */
  onConstraint<R>(
    constraint: string,
    reject: ConstraintRejection<Id, State, R>,
  ): Aggregate<Name, Id, State, Event, Command, Rejection | R>;
}

/**
 * The command type an aggregate accepts.
 *
 * @category type-level
 * @since 0.1.0
 */
export type CommandOf<A> =
  A extends Rooted<infer _T, infer _M, infer _I, infer _E, infer C, infer _R>
    ? C
    : A extends Aggregate<infer _N, infer _I, infer _S, infer _E, infer C, infer _R>
      ? C
      : never;

/**
 * The rejections an aggregate's handlers and constraint declarations can fail
 * with.
 *
 * @category type-level
 * @since 0.1.0
 */
export type RejectionOf<A> =
  A extends Rooted<infer _T, infer _M, infer _I, infer _E, infer _C, infer R>
    ? R
    : A extends Aggregate<infer _N, infer _I, infer _S, infer _E, infer _C, infer R>
      ? R
      : never;

/**
 * Define an aggregate. `id` encodes to the string that names an instance in
 * errors and outbox streams; `state` is what the repository stores; `events`
 * lists every event any handler may emit, so the kernel can encode them for
 * the outbox.
 *
 * `stored`, when given, is how a repository decodes a stored instance in
 * place of `state`: a union of the current state and older stored shapes
 * transformed into it (`Schema.decodeTo`), so instances saved before a
 * breaking change to `state` load upgraded. Writes always use `state`, so an
 * instance is stored in the current shape at its next accepted change. A
 * stored instance that `stored` can't decode fails `StoredStateInvalid` on load.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 *
 * class Opened extends Schema.TaggedClass<Opened>()("Opened", { owner: Schema.String }) {}
 * class Open extends Schema.TaggedClass<Open>()("Open", { owner: Schema.String }) {}
 *
 * export const Account = Aggregate.make("Account", {
 *   id: Schema.String,
 *   state: Schema.Struct({ owner: Schema.String, balance: Schema.Number }),
 *   events: [Opened],
 * }).creates(Open, ({ owner }) =>
 *   Effect.succeed(Decision.accept({ owner, balance: 0 }, [new Opened({ owner })])),
 * )
 * ```
 *
 * @example
 * ```ts
 * // Upgrading instances stored before `priority` was added.
 * import { Aggregate } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import * as SchemaTransformation from "effect/SchemaTransformation"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Task = Schema.Struct({ title: Schema.String, priority: Schema.Number })
 * const TaskV1 = Schema.Struct({ title: Schema.String }).pipe(
 *   Schema.decodeTo(
 *     Task,
 *     SchemaTransformation.transform({
 *       decode: ({ title }) => ({ title, priority: 0 }),
 *       encode: ({ title }) => ({ title }),
 *     }),
 *   ),
 * )
 *
 * const Tasks = Aggregate.make("Tasks", {
 *   id: Schema.String,
 *   state: Task,
 *   stored: Schema.Union([Task, TaskV1]),
 *   events: [],
 * })
 *
 * deepStrictEqual(Schema.decodeUnknownSync(Tasks.stored)({ title: "Ship" }), {
 *   title: "Ship",
 *   priority: 0,
 * })
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const make = <
  const Name extends string,
  Id,
  State,
  const Events extends ReadonlyArray<MessageSchema<Tagged>>,
>(
  name: Name,
  options: {
    readonly id: Schema.Codec<Id, string>;
    readonly state: Schema.Codec<State, unknown>;
    /** How a stored instance decodes, upgrading older shapes. Default `state`. */
    readonly stored?: Schema.Codec<State, unknown>;
    readonly events: Events;
  },
): Aggregate<Name, Id, State, Events[number]["Type"], never, never> =>
  build<Name, Id, State, Events[number]["Type"], never, never>(
    {
      name,
      id: options.id,
      state: options.state,
      stored: options.stored ?? options.state,
      events: options.events,
      Repository: repositoryKey<Name, Id, State>(name),
      History: historyKey<Name, Id, State>(name),
      instanceType: Option.none(),
      concerns: Option.none(),
    },
    [],
    [],
    {},
  );

/** The names of the types an assignment gives to `Root`, or to any other root. */
type AssignedTo<Assign, Root extends Type.Any> = {
  [K in keyof Assign]: Assign[K] extends Type.Any
    ? Assign[K]["name"] extends Root["name"]
      ? K
      : never
    : never;
}[keyof Assign];
type AssignedAway<Assign, Root extends Type.Any> = {
  [K in keyof Assign]: Assign[K] extends Type.Any
    ? Assign[K]["name"] extends Root["name"]
      ? never
      : K
    : never;
}[keyof Assign];

/**
 * The types among `Types` in the aggregate declared on `Root`: its extent,
 * less the types (and their subtypes) assigned to another root, unless they
 * are assigned back to `Root` themselves.
 *
 * @category type-level
 * @since 0.1.0
 */
export type MembersOf<Types extends Type.Any, Root extends Type.Any, Assign> =
  Ontology.ExtentOf<Types, Root> extends infer T
    ? T extends Type.Any
      ? T["name"] extends AssignedTo<Assign, Root>
        ? T
        : [Extract<T["ancestors"][number], AssignedAway<Assign, Root>>] extends [never]
          ? T
          : never
      : never
    : never;

/**
 * An ontology divided into aggregates: the root types each aggregate is
 * declared on, and which aggregate every type below a root belongs to. Build
 * one with {@link partition}.
 *
 * @category models
 * @since 0.1.0
 */
export interface Partition<Types extends Type.Any, Roots extends Types, Assign> {
  readonly ontology: Ontology.Ontology<Types>;
  readonly roots: ReadonlyArray<Roots>;
  /** The types in the aggregate declared on `root`, in the ontology's order. */
  readonly members: <Root extends Roots>(
    root: Root,
  ) => ReadonlyArray<MembersOf<Types, Root, Assign>>;
  /** The root of the aggregate `type` belongs to; `none` above every root. */
  readonly rootOf: (type: Types) => Option.Option<Roots>;
  /** An instance whose instance type is in the aggregate declared on `root`. */
  readonly instance: <Root extends Roots>(
    root: Root,
  ) => Schema.Codec<
    Type.Instance<MembersOf<Types, Root, Assign>>,
    Type.InstanceEncoded<MembersOf<Types, Root, Assign>>
  >;
  /** A type-level marker of the assignment; never present at runtime. */
  readonly "~assign"?: Assign;
}

/**
 * Divide `ontology` into the aggregates declared on `roots` (`AGG-004`). Each
 * type belongs to the aggregate of the one root it descends from. A type
 * whose supertypes reach several roots belongs to the one `assign` names for
 * it (keyed by type name), or else to the one every assigned supertype of it
 * names; its other supertypes still give it fields, but not commands. Throws
 * `DeclarationError` for such a type with no assignment, an assignment to a
 * root the type does not descend from, a root missing from the ontology, or a
 * root inside another root's extent (refinement would cross aggregates).
 *
 * @example
 * ```ts
 * import { Aggregate, Ontology, Type } from "@thomasfosterau/effect-domain"
 * import * as Option from "effect/Option"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Work = Type.make("Work", { fields: { title: Schema.String } })
 * const Event = Type.make("Event", { fields: { startsAt: Schema.String } })
 * const Seminar = Type.make("Seminar", { supertypes: [Event, Work] })
 *
 * const partition = Aggregate.partition(Ontology.make([Work, Event, Seminar]), {
 *   roots: [Work, Event],
 *   assign: { Seminar: Event },
 * })
 * deepStrictEqual(partition.members(Work).map((type) => type.name), ["Work"])
 * deepStrictEqual(partition.rootOf(Seminar).pipe(Option.map((root) => root.name)), Option.some("Event"))
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const partition: typeof Partitioning.partition = Partitioning.partition;

/**
 * An aggregate declared on a root type with {@link forRoot}. Its state is an
 * instance anywhere in the aggregate; `handles` declares a command on the
 * root, and `on(type).handles` one on a type below it, for the instances in
 * that type's extent.
 *
 * @category models
 * @since 0.1.0
 */
export interface Rooted<
  in out Root extends Type.Any,
  in out Members extends Type.Any,
  in out Id,
  in out Event extends Tagged,
  out Command extends Tagged,
  out Rejection,
> extends Aggregate<Root["name"], Id, Type.Instance<Members>, Event, Command, Rejection> {
  readonly root: Root;
  /** The types this aggregate covers. */
  readonly members: ReadonlyArray<Members>;

  creates<C extends Tagged, R = never>(
    command: MessageSchema<C>,
    decide: (
      command: C,
      context: DecideContext<Id>,
    ) => Effect.Effect<Decision.Accepted<Type.Instance<Members>, Event>, R>,
  ): Rooted<Root, Members, Id, Event, Command | C, Rejection | R>;

  /** Register a command on the root, so that every instance accepts it. */
  handles<C extends Tagged, R = never>(
    command: MessageSchema<C>,
    decide: (
      state: Type.Instance<Members>,
      command: C,
      context: DecideContext<Id>,
    ) => Effect.Effect<Decision.Decision<Type.Instance<Members>, Event>, R>,
  ): Rooted<Root, Members, Id, Event, Command | C, Rejection | R>;

  /**
   * Declare commands on `type`, for the instances in its extent. A handler
   * declared there overrides one for the same command on any supertype of
   * `type`, and an instance outside every handler's type fails
   * `CommandNotApplicable`. Throws `DeclarationError` when `type` is outside
   * this aggregate.
   */
  on<T extends Members>(
    type: T,
  ): {
    handles<C extends Tagged, R = never>(
      command: MessageSchema<C>,
      decide: (
        instance: InExtent<Members, T>,
        command: C,
        context: DecideContext<Id>,
      ) => Effect.Effect<Decision.Decision<Type.Instance<Members>, Event>, R>,
    ): Rooted<Root, Members, Id, Event, Command | C, Rejection | R | CommandNotApplicable>;
  };

  onConstraint<R>(
    constraint: string,
    reject: ConstraintRejection<Id, Type.Instance<Members>, R>,
  ): Rooted<Root, Members, Id, Event, Command, Rejection | R>;
}

/**
 * Declare the aggregate on `root`, one of `partition`'s roots. It is named
 * after the root, its repository is keyed by the root and holds every
 * instance in the aggregate, and its state is `partition.instance(root)`.
 * `events` lists every event any handler may emit. Throws `DeclarationError`
 * when `root` is not one of the partition's roots.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision, Ontology, Type } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 *
 * const Work = Type.make("Work", { fields: { title: Schema.String } })
 * const Book = Type.make("Book", { supertypes: [Work], fields: { isbn: Schema.String } })
 * const partition = Aggregate.partition(Ontology.make([Work, Book]), { roots: [Work] })
 *
 * class Retitled extends Schema.TaggedClass<Retitled>()("Retitled", { title: Schema.String }) {}
 * class Retitle extends Schema.TaggedClass<Retitle>()("Retitle", { title: Schema.String }) {}
 * class Reissue extends Schema.TaggedClass<Reissue>()("Reissue", { isbn: Schema.String }) {}
 *
 * export const Works = Aggregate.forRoot(Work, { partition, id: Schema.String, events: [Retitled] })
 *   .handles(Retitle, (work, { title }) =>
 *     Effect.succeed(Decision.accept(Type.patch(work, { title }), [new Retitled({ title })])),
 *   )
 *   .on(Book)
 *   .handles(Reissue, (book, { isbn }) => Effect.succeed(Decision.accept(Type.patch(book, { isbn }), [])))
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const forRoot: typeof Partitioning.forRoot = Partitioning.forRoot;

/**
 * What an accepted command returns: the state and version it left the
 * instance at, and the events it recorded.
 *
 * @category models
 * @since 0.2.2
 */
export interface Receipt<out Id, out State, out Event> {
  readonly id: Id;
  readonly state: State;
  readonly version: Repository.Version;
  /** The events recorded; empty when the decision was `Unchanged`. */
  readonly events: ReadonlyArray<Event>;
}

/**
 * The former name of {@link Receipt}.
 *
 * @deprecated Use `Receipt`.
 * @category models
 * @since 0.1.0
 */
export type Executed<Id, State, Event> = Receipt<Id, State, Event>;

/**
 * The time, actor and tenant a command commits with, which {@link decide}
 * stamps the next state with (`STAMP-001`). Whether the command archives or
 * restores is read from the command itself.
 *
 * @category models
 * @since 0.1.0
 */
export type Commit = Omit<Stamp.Commit, "archiving">;

/**
 * Decide one command against one instance's current state, with no
 * repository, outbox or transaction: the handler {@link send} would run,
 * behind the same tenant and archive checks (`TENANT-001`, `ARCHIVE-001`),
 * with the accepted state stamped for `commit` (`STAMP-001`). `current` is
 * `none` for an instance that does not exist yet. Use it where another host
 * stores the state, such as an event-sourced runtime or a client replica;
 * nothing is saved or recorded.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision } from "@thomasfosterau/effect-domain"
 * import * as DateTime from "effect/DateTime"
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * class Opened extends Schema.TaggedClass<Opened>()("Opened", { owner: Schema.String }) {}
 * class Open extends Schema.TaggedClass<Open>()("Open", { owner: Schema.String }) {}
 *
 * const Account = Aggregate.make("Account", {
 *   id: Schema.String,
 *   state: Schema.Struct({ owner: Schema.String }),
 *   events: [Opened],
 * }).creates(Open, ({ owner }) => Effect.succeed(Decision.accept({ owner }, [new Opened({ owner })])))
 *
 * const decision = Effect.runSync(
 *   Aggregate.decide(Account, "a-1", new Open({ owner: "ada" }), Option.none(), {
 *     at: DateTime.makeUnsafe(0),
 *     actor: Option.none(),
 *     tenant: Option.none(),
 *   }),
 * )
 * deepStrictEqual(decision._tag === "Accepted" && decision.state, { owner: "ada" })
 * ```
 *
 * @category execution
 * @since 0.1.0
 */
export const decide: typeof Sending.decide = Sending.decide;

/**
 * Send one command to one instance, inside the caller's transaction:
 * load the instance, {@link decide}, save at the expected version, and record
 * the events in the outbox (`AGG-001`, `AGG-002`). On an aggregate declared on
 * a root type, the saved state carries the commit's stamps (`STAMP-001`): its
 * time from `Clock`, `Audit.CurrentActor` and `Tenancy.CurrentTenant`. A
 * command on a tenant-scoped instance outside the current tenant fails
 * `CrossTenantAccess` (`TENANT-001`), and one other than archiving or
 * restoring on an archived instance fails `InstanceArchived` (`ARCHIVE-001`),
 * both before the handler runs. A rejection, a `VersionConflict` or a backend failure
 * fails the effect, and the enclosing `Transaction.atomically` rolls back
 * everything in it. A save that breaks a constraint fails with the rejection
 * declared for it by {@link Aggregate.onConstraint} (`AGG-003`), and dies
 * when none is. A stored instance that no longer decodes fails
 * `StoredStateInvalid` before the handler runs. Every save carries the
 * change's action, time, actor and `History.withDetails` details for a backend
 * that keeps versions (`HISTORY-001`).
 *
 * `options.expected` is the version the caller saw when it made its change:
 * an instance at any other version fails `StaleVersion` before the handler
 * runs (`HISTORY-002`). It says nothing of an instance that does not exist, so
 * a creating command ignores it.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision, Transaction } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Schema from "effect/Schema"
 * import { strictEqual } from "node:assert"
 *
 * class Opened extends Schema.TaggedClass<Opened>()("Opened", { owner: Schema.String }) {}
 * class Open extends Schema.TaggedClass<Open>()("Open", { owner: Schema.String }) {}
 *
 * const Account = Aggregate.make("Account", {
 *   id: Schema.String,
 *   state: Schema.Struct({ owner: Schema.String }),
 *   events: [Opened],
 * }).creates(Open, ({ owner }) => Effect.succeed(Decision.accept({ owner }, [new Opened({ owner })])))
 *
 * const program = Transaction.atomically(Aggregate.send(Account, "a-1", new Open({ owner: "ada" })))
 *
 * const receipt = Effect.runSync(
 *   program.pipe(Effect.provide(Testing.repository(Account).pipe(Layer.provideMerge(Testing.layer)))),
 * )
 * strictEqual(receipt.version, 0n)
 * ```
 *
 * @category execution
 * @since 0.2.2
 */
export const send: typeof Sending.send = Sending.send;

/**
 * The former name of {@link send}.
 *
 * @deprecated Use `send`.
 * @category execution
 * @since 0.1.0
 */
export const execute: typeof send = send;

/**
 * How {@link revert} takes an instance back.
 *
 * @category models
 * @since 0.2.0
 */
export interface Revert<Id, State, Event extends Tagged, Rejects> {
  /** The past version to go back to. */
  readonly version: Repository.Version;
  /**
   * The next state and events, from the current and the past state. Pure, as
   * a handler is; `History.reapply` builds the usual next state.
   */
  readonly decide: (
    current: State,
    past: State,
    context: DecideContext<Id>,
  ) => Effect.Effect<Decision.Decision<State, Event>, Rejects>;
  /** As in {@link send}'s options: the version the caller saw. */
  readonly expected?: Repository.Version;
}

/**
 * Take an instance back to a past version, as a new version, inside the
 * caller's transaction. The past state comes from the aggregate's `History`
 * port, never from the caller (`HISTORY-001`), and `decide` makes the next
 * state from it. Everything else is as in {@link send}: the tenant and
 * archive checks, the stamps, the save at the loaded version, the declared
 * constraint rejections and the outbox. A version the history does not hold
 * fails `VersionNotFound`; an archived instance fails `InstanceArchived`, so
 * restore it first, in the same transaction.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision, Transaction } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * class Write extends Schema.TaggedClass<Write>()("Write", { text: Schema.String }) {}
 * const Notes = Aggregate.make("Note", { id: Schema.String, state: Schema.String, events: [] })
 *   .handles(Write, (_, { text }) => Effect.succeed(Decision.accept(text)))
 *
 * const program = Transaction.atomically(
 *   Effect.gen(function* () {
 *     yield* Aggregate.send(Notes, "n-1", new Write({ text: "second" }))
 *     return yield* Aggregate.revert(Notes, "n-1", {
 *       version: 0n,
 *       decide: (_current, past) => Effect.succeed(Decision.accept(past)),
 *     })
 *   }),
 * )
 * const backend = Testing.repository(Notes, { given: [["n-1", "first"]] }).pipe(
 *   Layer.provideMerge(Testing.layer),
 * )
 * const { state, version } = Effect.runSync(program.pipe(Effect.provide(backend)))
 * deepStrictEqual({ state, version }, { state: "first", version: 2n })
 * ```
 *
 * @category execution
 * @since 0.2.0
 */
export const revert: typeof Sending.revert = Sending.revert;

/**
 * The commit a command made now would carry: the time from `Clock`, and the
 * ids of `Audit.CurrentActor` and `Tenancy.CurrentTenant` when they are
 * provided. {@link send} decides with it; a host that keeps its own clock
 * replaces `at`.
 *
 * @category execution
 * @since 0.1.0
 */
export const currentCommit: typeof Sending.currentCommit = Sending.currentCommit;

/**
 * What a repository read for `id`, checked against `Tenancy.CurrentTenant`
 * (`TENANT-001`): an instance of a tenant-scoped type stamped with another
 * tenant, or read with no tenant in scope, fails `CrossTenantAccess`, so a
 * `load` never hands one out. Every `Repository.load` passes what it read
 * through it; on an aggregate with no stamped concerns it changes nothing.
 *
 * @example
 * ```ts
 * import { Aggregate, Ontology, Tenancy, Type } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import * as Schema from "effect/Schema"
 * import { strictEqual } from "node:assert"
 *
 * const Note = Type.make("Note", { fields: { text: Schema.String, ...Tenancy.fields } })
 * const Notes = Aggregate.forRoot(Note, {
 *   partition: Aggregate.partition(Ontology.make([Note]), { roots: [Note] }),
 *   id: Schema.String,
 *   events: [],
 * })
 * const loaded = Option.some({ state: Type.of(Note, { text: "hi", tenantId: "acme" }), version: 0n })
 *
 * const elsewhere = Aggregate.scopeLoaded(Notes, "n-1", loaded).pipe(Tenancy.withTenant("globex"))
 * strictEqual(Effect.runSync(Effect.flip(elsewhere))._tag, "CrossTenantAccess")
 * ```
 *
 * @category execution
 * @since 0.1.0
 */
export const scopeLoaded: typeof Sending.scopeLoaded = Sending.scopeLoaded;
