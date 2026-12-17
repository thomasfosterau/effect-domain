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
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Number from "effect/Number";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Archive from "./Archive.ts";
import { CurrentActor } from "./Audit.ts";
import * as Decision from "./Decision.ts";
import {
  AggregateAlreadyExists,
  AggregateNotFound,
  CommandNotApplicable,
  type ConstraintViolated,
  CrossTenantAccess,
  DeclarationError,
  InstanceArchived,
  type StoredStateInvalid,
  type TransientFailure,
  type VersionConflict,
} from "./Errors.ts";
import type * as Ontology from "./Ontology.ts";
import { Outbox, type Event as OutboxEvent } from "./Outbox.ts";
import type * as Repository from "./Repository.ts";
import type * as Trait from "./Trait.ts";
import * as Stamp from "./Stamp.ts";
import { CurrentTenant } from "./Tenancy.ts";
import type { InTransaction } from "./Transaction.ts";
import * as Type from "./Type.ts";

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
 * @since 0.1.0
 */
export interface HandlerContext<out Id> {
  readonly id: Id;
}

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
  /** `next` stamped for `commit`; `none` when a tenant-scoped create has no tenant. */
  readonly stamp: (
    next: State,
    previous: Option.Option<State>,
    commit: Stamp.Commit,
  ) => Option.Option<State>;
}

/** What `execute` hands a handler: the id, and the names errors carry. */
interface DispatchContext<Id> extends HandlerContext<Id> {
  readonly name: string;
  readonly encodedId: string;
}

/** One registered handler, with its command type erased. */
interface Handler<Id, State, Event, Rejection> {
  /** Whether `command` is the one this handler was registered for. */
  readonly accepts: (command: Tagged) => boolean;
  /** The type it is declared on; `none` for a creating command or a plain aggregate's. */
  readonly on: Option.Option<Type.Any>;
  /** Whether a trait the type includes gives it, so that one the type declares itself wins. */
  readonly fromTrait: boolean;
  readonly decide: (
    command: Tagged,
    current: Option.Option<State>,
    context: DispatchContext<Id>,
  ) => Effect.Effect<
    Decision.Decision<State, Event>,
    Rejection | AggregateNotFound | AggregateAlreadyExists
  >;
  /** The failure when the command reaches an instance outside every handler's type. */
  readonly inapplicable: (
    command: Tagged,
    context: DispatchContext<Id> & { readonly type: string },
  ) => Effect.Effect<never, Rejection>;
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
  readonly commands: ReadonlyArray<Schema.Top>;
  /**
   * The context key of this aggregate's repository. Provide it with
   * `Layer.succeed(Aggregate.Repository, repository)` or an adapter's builder.
   */
  readonly Repository: Context.Service<Repository.For<Name>, Repository.Repository<Id, State>>;
  /** The registered handlers; see {@link execute} for which one runs. */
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
  readonly constraints: R.ReadonlyRecord<string, ConstraintRejection<Id, State, Rejection>>;

  /**
   * Register a command that creates an instance. It fails
   * `AggregateAlreadyExists` when the id is taken.
   */
  creates<C extends Tagged, R = never>(
    command: MessageSchema<C>,
    decide: (
      command: C,
      context: HandlerContext<Id>,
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
      context: HandlerContext<Id>,
    ) => Effect.Effect<Decision.Decision<State, Event>, R>,
  ): Aggregate<Name, Id, State, Event, Command | C, Rejection | R>;

  /**
   * Declare the rejection for a database constraint, named as the backend
   * reports it. When a save fails `ConstraintViolated` for `constraint`,
   * `execute` fails with what `reject` builds instead; a violation of an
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

const unreachable = (command: Tagged, context: DispatchContext<unknown>) =>
  Effect.die(`${context.name} has no handler for ${command._tag}`);

const notApplicable = (
  command: Tagged,
  context: DispatchContext<unknown> & { readonly type: string },
) =>
  Effect.fail(
    new CommandNotApplicable({
      aggregate: context.name,
      id: context.encodedId,
      command: command._tag,
      type: context.type,
    }),
  );

/** A handler for a creating command, which fails `AggregateAlreadyExists` on a taken id. */
const creating = <Id, State, Event extends Tagged, C extends Tagged, R>(
  command: MessageSchema<C>,
  decide: (
    command: C,
    context: HandlerContext<Id>,
  ) => Effect.Effect<Decision.Accepted<State, Event>, R>,
): Handler<Id, State, Event, R> => {
  const is = Schema.is(command);
  return {
    accepts: is,
    on: Option.none(),
    fromTrait: false,
    decide: (input, current, context) =>
      !is(input)
        ? unreachable(input, context)
        : Option.isSome(current)
          ? Effect.fail(
              new AggregateAlreadyExists({ aggregate: context.name, id: context.encodedId }),
            )
          : decide(input, { id: context.id }),
    inapplicable: unreachable,
  };
};

/**
 * A handler for a command on an existing instance, which fails
 * `AggregateNotFound` when there is none. `applies` narrows the state to the
 * extent of the type it is declared on, if any.
 */
const updating = <Id, State, Narrowed extends State, Event extends Tagged, C extends Tagged, R, F>(
  on: Option.Option<Type.Any>,
  command: MessageSchema<C>,
  applies: (state: State) => state is Narrowed,
  decide: (
    state: Narrowed,
    command: C,
    context: HandlerContext<Id>,
  ) => Effect.Effect<Decision.Decision<State, Event>, R>,
  inapplicable: (
    command: Tagged,
    context: DispatchContext<Id> & { readonly type: string },
  ) => Effect.Effect<never, F>,
): Handler<Id, State, Event, R | F> => {
  const is = Schema.is(command);
  return {
    accepts: is,
    on,
    fromTrait: false,
    decide: (input, current, context) =>
      Option.match(current, {
        onNone: () =>
          Effect.fail(new AggregateNotFound({ aggregate: context.name, id: context.encodedId })),
        onSome: (state) =>
          is(input) && applies(state)
            ? decide(state, input, { id: context.id })
            : unreachable(input, context),
      }),
    inapplicable,
  };
};

const everything = <State>(_: State): _ is State => true;

const build = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  definition: Pick<
    Aggregate<Name, Id, State, Event, Command, Rejection>,
    "name" | "id" | "state" | "stored" | "events" | "Repository" | "instanceType" | "concerns"
  >,
  commands: ReadonlyArray<Schema.Top>,
  handlers: ReadonlyArray<Handler<Id, State, Event, Rejection>>,
  constraints: R.ReadonlyRecord<string, ConstraintRejection<Id, State, Rejection>>,
): Aggregate<Name, Id, State, Event, Command, Rejection> => ({
  ...definition,
  commands,
  handlers,
  constraints,
  creates: (command, decide) =>
    build<
      Name,
      Id,
      State,
      Event,
      Command | (typeof command)["Type"],
      Rejection | Effect.Error<ReturnType<typeof decide>>
    >(definition, [...commands, command], [...handlers, creating(command, decide)], constraints),
  handles: (command, decide) =>
    build<
      Name,
      Id,
      State,
      Event,
      Command | (typeof command)["Type"],
      Rejection | Effect.Error<ReturnType<typeof decide>>
    >(
      definition,
      [...commands, command],
      [...handlers, updating(Option.none(), command, everything, decide, unreachable)],
      constraints,
    ),
  onConstraint: <Rejects>(constraint: string, reject: ConstraintRejection<Id, State, Rejects>) =>
    build<Name, Id, State, Event, Command, Rejection | Rejects>(definition, commands, handlers, {
      ...constraints,
      [constraint]: reject,
    }),
});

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
      instanceType: Option.none(),
      concerns: Option.none(),
    },
    [],
    [],
    {},
  );

const repositoryKey = <Name extends string, Id, State>(name: Name) =>
  Context.Service<Repository.For<Name>, Repository.Repository<Id, State>>(
    `effect-domain/Repository/${name}`,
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

/** {@link Partition} with its type parameters erased, as {@link partition} builds it. */
interface Erased {
  readonly ontology: Ontology.Ontology<Type.Any>;
  readonly roots: ReadonlyArray<Type.Any>;
  readonly members: (root: Type.Any) => ReadonlyArray<Type.Any>;
  readonly rootOf: (type: Type.Any) => Option.Option<Type.Any>;
  readonly instance: (root: Type.Any) => Schema.Top;
}

interface Problem {
  readonly type: string;
  readonly message: string;
}

/** The declaration problems of `roots` and `assigned` over `ontology`, in the order found. */
const problemsOf = (
  ontology: Ontology.Ontology<Type.Any>,
  roots: ReadonlyArray<Type.Any>,
  assigned: R.ReadonlyRecord<string, Type.Any>,
): ReadonlyArray<Problem> => [
  ...Arr.flatMap(roots, (root) =>
    Arr.contains(ontology.types, root)
      ? []
      : [{ type: root.name, message: `the root ${root.name} is not in the ontology` }],
  ),
  ...Arr.flatMap(roots, (root) =>
    Arr.map(
      Arr.filter(roots, (other) => other !== root && Type.isSubtypeOf(root, other)),
      (other) => ({
        type: root.name,
        message: `the root ${root.name} is in ${other.name}'s extent; declare one aggregate on ${other.name}`,
      }),
    ),
  ),
  ...Arr.flatMap(R.toEntries(assigned), ([name, root]) =>
    Option.match(ontology.get(name), {
      onNone: () => [
        { type: name, message: `${name} is assigned to ${root.name} but is not in the ontology` },
      ],
      onSome: (type) =>
        Type.isSubtypeOf(type, root)
          ? []
          : [
              {
                type: name,
                message: `${name} is assigned to ${root.name} but does not descend from it`,
              },
            ],
    }),
  ),
];

/**
 * The root whose aggregate `type` belongs to, or the problem that leaves it
 * unplaced: a type reaching several roots takes its own assignment, else the
 * one every assigned supertype of it names.
 */
const placement = (
  type: Type.Any,
  roots: ReadonlyArray<Type.Any>,
  assigned: R.ReadonlyRecord<string, Type.Any>,
): Result.Result<Option.Option<Type.Any>, Problem> => {
  const candidates = Arr.filter(roots, (root) => Type.isSubtypeOf(type, root));
  if (candidates.length <= 1) {
    return Result.succeed(Arr.head(candidates));
  }
  const inherited = Arr.dedupe(
    Arr.getSomes(
      Arr.map(
        Arr.filter(type.ancestors, (name) => name !== type.name),
        (name) => R.get(assigned, name),
      ),
    ),
  );
  return Option.match(
    Option.orElse(R.get(assigned, type.name), () =>
      inherited.length === 1 ? Arr.head(inherited) : Option.none(),
    ),
    {
      onSome: (root) => Result.succeed(Option.some(root)),
      onNone: () =>
        Result.fail({
          type: type.name,
          message: `${type.name} reaches the roots ${Arr.map(candidates, (root) => root.name).join(" and ")}; assign it to one`,
        }),
    },
  );
};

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
export function partition<
  Types extends Type.Any,
  const Roots extends ReadonlyArray<Types>,
  const Assign extends { readonly [K in Types["name"]]?: Roots[number] },
>(
  ontology: Ontology.Ontology<Types>,
  options: { readonly roots: Roots; readonly assign?: Assign },
): Partition<Types, Roots[number], Assign>;
export function partition(
  ontology: Ontology.Ontology<Type.Any>,
  options: {
    readonly roots: ReadonlyArray<Type.Any>;
    readonly assign?: Partial<R.ReadonlyRecord<string, Type.Any>>;
  },
): Erased {
  const { roots } = options;
  const assigned = R.getSomes(R.map(options.assign ?? {}, Option.fromUndefinedOr));
  const placed = Arr.map(ontology.types, (type) =>
    Result.map(placement(type, roots, assigned), (root) => [type, root] as const),
  );
  const [resolved, unplaced] = Arr.partition(placed, (result) => result);
  const problem = Arr.head([...problemsOf(ontology, roots, assigned), ...unplaced]);
  if (Option.isSome(problem)) {
    throw new DeclarationError(problem.value);
  }
  const members = (root: Type.Any) =>
    Arr.filterMap(resolved, ([type, owner]) =>
      Option.contains(owner, root) ? Result.succeed(type) : Result.failVoid,
    );
  return {
    ontology,
    roots,
    members,
    rootOf: (type) =>
      Option.flatMap(
        Arr.findFirst(resolved, ([candidate]) => candidate === type),
        ([, owner]) => owner,
      ),
    instance: (root) => Schema.Union(Arr.map(members(root), (type) => type.instance)),
  };
}

/** The instances of `Members` in `T`'s extent. */
type InExtent<Members extends Type.Any, T extends Type.Any> = Type.Instance<
  Ontology.ExtentOf<Members, T>
>;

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
      context: HandlerContext<Id>,
    ) => Effect.Effect<Decision.Accepted<Type.Instance<Members>, Event>, R>,
  ): Rooted<Root, Members, Id, Event, Command | C, Rejection | R>;

  /** Register a command on the root, so that every instance accepts it. */
  handles<C extends Tagged, R = never>(
    command: MessageSchema<C>,
    decide: (
      state: Type.Instance<Members>,
      command: C,
      context: HandlerContext<Id>,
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
        context: HandlerContext<Id>,
      ) => Effect.Effect<Decision.Decision<Type.Instance<Members>, Event>, R>,
    ): Rooted<Root, Members, Id, Event, Command | C, Rejection | R | CommandNotApplicable>;
  };

  onConstraint<R>(
    constraint: string,
    reject: ConstraintRejection<Id, Type.Instance<Members>, R>,
  ): Rooted<Root, Members, Id, Event, Command, Rejection | R>;
}

/** Whether `instance`'s instance type is in `type`'s extent, among `members`. */
const inExtentOf =
  <Members extends Type.Any, T extends Type.Any>(members: ReadonlyArray<Members>, type: T) =>
  (instance: Type.Instance<Members>): instance is Type.Instance<Members> & InExtent<Members, T> =>
    Arr.some(members, (member) => member.name === instance.type && Type.isSubtypeOf(member, type));

const buildRooted = <
  Root extends Type.Any,
  Members extends Type.Any,
  Id,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  definition: Pick<
    Rooted<Root, Members, Id, Event, Command, Rejection>,
    | "name"
    | "id"
    | "state"
    | "stored"
    | "events"
    | "Repository"
    | "instanceType"
    | "concerns"
    | "root"
    | "members"
  >,
  commands: ReadonlyArray<Schema.Top>,
  handlers: ReadonlyArray<Handler<Id, Type.Instance<Members>, Event, Rejection>>,
  constraints: R.ReadonlyRecord<string, ConstraintRejection<Id, Type.Instance<Members>, Rejection>>,
): Rooted<Root, Members, Id, Event, Command, Rejection> => ({
  ...definition,
  commands,
  handlers,
  constraints,
  creates: (command, decide) =>
    buildRooted<
      Root,
      Members,
      Id,
      Event,
      Command | (typeof command)["Type"],
      Rejection | Effect.Error<ReturnType<typeof decide>>
    >(definition, [...commands, command], [...handlers, creating(command, decide)], constraints),
  handles: (command, decide) =>
    buildRooted<
      Root,
      Members,
      Id,
      Event,
      Command | (typeof command)["Type"],
      Rejection | Effect.Error<ReturnType<typeof decide>>
    >(
      definition,
      [...commands, command],
      [
        ...handlers,
        updating(Option.some(definition.root), command, everything, decide, unreachable),
      ],
      constraints,
    ),
  on: (type) => {
    if (!Arr.contains(definition.members, type)) {
      throw new DeclarationError({
        type: type.name,
        message: `${type.name} is not in ${definition.name}'s aggregate, so it cannot declare its commands`,
      });
    }
    return {
      handles: (command, decide) =>
        buildRooted<
          Root,
          Members,
          Id,
          Event,
          Command | (typeof command)["Type"],
          Rejection | Effect.Error<ReturnType<typeof decide>> | CommandNotApplicable
        >(
          definition,
          [...commands, command],
          [
            ...handlers,
            updating(
              Option.some(type),
              command,
              inExtentOf(definition.members, type),
              decide,
              notApplicable,
            ),
          ],
          constraints,
        ),
    };
  },
  onConstraint: <Rejects>(
    constraint: string,
    reject: ConstraintRejection<Id, Type.Instance<Members>, Rejects>,
  ) =>
    buildRooted<Root, Members, Id, Event, Command, Rejection | Rejects>(
      definition,
      commands,
      handlers,
      { ...constraints, [constraint]: reject },
    ),
});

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
export function forRoot<
  Types extends Type.Any,
  Roots extends Types,
  Assign,
  const Root extends Roots,
  Id,
  const Events extends ReadonlyArray<MessageSchema<Tagged>>,
>(
  root: Root,
  options: {
    readonly partition: Partition<Types, Roots, Assign>;
    readonly id: Schema.Codec<Id, string>;
    /** How a stored instance decodes, upgrading older shapes (see {@link make}). Default the state. */
    readonly stored?: Schema.Codec<Type.Instance<MembersOf<Types, Root, Assign>>, unknown>;
    readonly events: Events;
  },
): Rooted<
  Root,
  MembersOf<Types, Root, Assign>,
  Id,
  Events[number]["Type"] | Trait.EventOf<TraitsOf<MembersOf<Types, Root, Assign>>>,
  Trait.CommandOf<TraitsOf<MembersOf<Types, Root, Assign>>>,
  TraitRejectionOf<TraitsOf<MembersOf<Types, Root, Assign>>>
>;
export function forRoot(
  root: Type.Any,
  options: {
    readonly partition: Partition<Type.Any, Type.Any, unknown>;
    readonly id: Schema.Codec<unknown, string>;
    readonly stored?: Schema.Codec<Type.Instance<Type.Any>, unknown>;
    readonly events: ReadonlyArray<MessageSchema<Tagged>>;
  },
): Rooted<Type.Any, Type.Any, unknown, Tagged, Tagged, unknown> {
  const { partition: divided, id } = options;
  if (!Arr.contains(divided.roots, root)) {
    throw new DeclarationError({
      type: root.name,
      message: `${root.name} is not one of the partition's roots`,
    });
  }
  const members = divided.members(root);
  const included = traitHandlers(members);
  const traits = Arr.dedupe(Arr.flatMap(members, (member) => member.traits));
  const typeOf = (instance: Type.Instance<Type.Any>): Type.Any =>
    Option.getOrElse(
      Arr.findFirst(divided.ontology.types, (type) => type.name === instance.type),
      () => root,
    );
  const state = divided.instance(root);
  return buildRooted(
    {
      name: root.name,
      id,
      state,
      stored: options.stored ?? state,
      events: Arr.dedupe([...options.events, ...Arr.flatMap(traits, (trait) => trait.events)]),
      Repository: repositoryKey(root.name),
      instanceType: Option.some(typeOf),
      concerns: Option.some({
        tenantOf: (instance) => Stamp.tenantOf(typeOf(instance), instance.fields),
        isArchived: (instance) => Stamp.isArchived(typeOf(instance), instance.fields),
        stamp: (next, previous, commit) => Stamp.apply(typeOf(next), next, previous, commit),
      }),
      root,
      members,
    },
    Arr.dedupe(Arr.map(included, ({ command }) => command)),
    Arr.map(included, ({ handler }) => handler),
    {},
  );
}

/** The traits the types `Members` include. */
type TraitsOf<Members extends Type.Any> = Members["traits"][number];

/** A trait's rejections, and `CommandNotApplicable` for an instance outside its including type. */
type TraitRejectionOf<Traits> = [Traits] extends [never]
  ? never
  : Trait.RejectionOf<Traits> | CommandNotApplicable;

/**
 * The handlers the traits of `members` give them: each registered on the
 * member nearest the root that includes it, which its subtypes then inherit.
 * A trait's handler keeps only the trait's fields (and the statements) of the
 * state it returns.
 */
const traitHandlers = (
  members: ReadonlyArray<Type.Any>,
): ReadonlyArray<{
  readonly command: MessageSchema<Tagged>;
  readonly handler: Handler<unknown, Type.Instance<Type.Any>, Tagged, Tagged>;
}> =>
  Arr.flatMap(members, (member) =>
    Arr.flatMap(
      Arr.filter(
        member.traits,
        (trait: Trait.Any) =>
          !Arr.some(
            members,
            (other) =>
              other !== member &&
              Type.isSubtypeOf(member, other) &&
              Arr.contains(other.traits, trait),
          ),
      ),
      (trait: Trait.Any) =>
        Arr.map(trait.handlers, (traitHandler: Trait.Handler) => ({
          command: traitHandler.command,
          handler: {
            ...updating(
              Option.some(member),
              traitHandler.command,
              inExtentOf(members, member),
              (
                instance: Type.Instance<Type.Any>,
                command: Tagged,
                context: HandlerContext<unknown>,
              ) =>
                Effect.map(
                  traitHandler.decide(instance, command, context),
                  (decision): Decision.Decision<Type.Instance<Type.Any>, Tagged> =>
                    Decision.isUnchanged(decision)
                      ? decision
                      : Decision.accept(
                          keepTraitFields(trait, instance, decision.state),
                          decision.events,
                        ),
                ),
              notApplicable,
            ),
            fromTrait: true,
          },
        })),
    ),
  );

/** `instance` with `trait`'s fields and the statements taken from `next`. */
const keepTraitFields = (
  trait: Trait.Any,
  instance: Type.Instance<Type.Any>,
  next: Trait.Including<Schema.Struct.Fields>,
): Type.Instance<Type.Any> => ({
  ...instance,
  fields: {
    ...R.filter(instance.fields, (_, field) => !R.has(trait.fields, field)),
    ...R.filter(next.fields, (_, field) => R.has(trait.fields, field)),
  },
  statements: next.statements,
});

/** `type` and its supertypes, nearest first: a breadth-first walk in declaration order. */
const lineage = (
  frontier: ReadonlyArray<Type.Any>,
  seen: ReadonlyArray<string> = [],
): ReadonlyArray<string> => {
  const fresh = Arr.dedupe(
    Arr.filter(
      Arr.map(frontier, (type) => type.name),
      (name) => !Arr.contains(seen, name),
    ),
  );
  return Arr.isReadonlyArrayNonEmpty(fresh)
    ? lineage(
        Arr.flatMap(frontier, (type) => type.supertypes),
        [...seen, ...fresh],
      )
    : seen;
};

/**
 * The handler that decides `command`. Without a stored instance (or on a
 * plain aggregate) it is the first registered for the command. Otherwise it
 * is the one declared on the type nearest the instance type: no other
 * applicable handler's type is a subtype of its type, and among unrelated
 * ones the nearer in the instance type's lineage wins, then one the type
 * declares itself over one a trait gives it, then the earlier registered.
 */
const dispatch = <Id, State, Event extends Tagged, Rejection>(
  aggregate: Pick<
    Aggregate<string, Id, State, Event, Tagged, Rejection>,
    "handlers" | "instanceType"
  >,
  command: Tagged,
  current: Option.Option<State>,
  context: DispatchContext<Id>,
): Effect.Effect<
  Decision.Decision<State, Event>,
  Rejection | AggregateNotFound | AggregateAlreadyExists
> => {
  const accepting = Arr.filter(aggregate.handlers, (handler) => handler.accepts(command));
  const typed = Option.flatMap(current, (state) =>
    Option.map(aggregate.instanceType, (typeOf) => typeOf(state)),
  );
  const chosen = Option.match(typed, {
    onNone: () => Arr.head(accepting),
    onSome: (type) => {
      const applicable = Arr.filter(accepting, (handler) =>
        Option.match(handler.on, {
          onNone: () => true,
          onSome: (on) => Type.isSubtypeOf(type, on),
        }),
      );
      const declared = Arr.getSomes(
        Arr.map(applicable, (handler) => Option.map(handler.on, (on) => ({ handler, on }))),
      );
      const nearest = Arr.filter(
        declared,
        ({ on }) =>
          !Arr.some(declared, (other) => other.on !== on && Type.isSubtypeOf(other.on, on)),
      );
      const order = lineage([type]);
      return Option.orElse(
        Option.map(
          Arr.head(
            Arr.sortWith(
              nearest,
              ({ on, handler }) => order.indexOf(on.name) * 2 + (handler.fromTrait ? 1 : 0),
              Number.Order,
            ),
          ),
          ({ handler }) => handler,
        ),
        () => Arr.head(applicable),
      );
    },
  });
  return Option.match(chosen, {
    onSome: (handler) => handler.decide(command, current, context),
    onNone: () =>
      Option.match(Arr.head(accepting), {
        // Unreachable through the types: every `Command` has a handler.
        onNone: () => unreachable(command, context),
        onSome: (handler) =>
          handler.inapplicable(command, {
            ...context,
            type: Option.match(typed, { onNone: () => "", onSome: (type) => type.name }),
          }),
      }),
  });
};

/**
 * The outcome of an executed command.
 *
 * @category models
 * @since 0.1.0
 */
export interface Executed<out Id, out State, out Event> {
  readonly id: Id;
  readonly state: State;
  readonly version: Repository.Version;
  /** The events recorded; empty when the decision was `Unchanged`. */
  readonly events: ReadonlyArray<Event>;
}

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
 * repository, outbox or transaction: the handler {@link execute} would run,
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
export const decide = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  id: Id,
  command: Command,
  current: Option.Option<State>,
  commit: Commit,
): Effect.Effect<
  Decision.Decision<State, Event>,
  Rejection | AggregateNotFound | AggregateAlreadyExists | CrossTenantAccess | InstanceArchived
> =>
  Effect.gen(function* () {
    const encodedId = yield* Schema.encodeEffect(aggregate.id)(id).pipe(Effect.orDie);
    const stamped: Stamp.Commit = { ...commit, archiving: Archive.intentOf(command) };
    const context = { id, name: aggregate.name, encodedId };
    const crossTenant = new CrossTenantAccess({ aggregate: aggregate.name, id: encodedId });
    if (Option.isSome(aggregate.concerns) && Option.isSome(current)) {
      const concerns = aggregate.concerns.value;
      const tenant = concerns.tenantOf(current.value);
      if (Option.isSome(tenant) && !Option.contains(stamped.tenant, tenant.value)) {
        return yield* crossTenant;
      }
      if (concerns.isArchived(current.value) && stamped.archiving === "keep") {
        return yield* new InstanceArchived({
          aggregate: aggregate.name,
          id: encodedId,
          command: command._tag,
        });
      }
    }
    const decision = yield* dispatch(aggregate, command, current, context);
    if (Decision.isUnchanged(decision)) {
      return decision;
    }
    const state = yield* Option.match(aggregate.concerns, {
      onNone: () => Effect.succeed(decision.state),
      onSome: (concerns) =>
        Effect.fromOption(concerns.stamp(decision.state, current, stamped)).pipe(
          Effect.mapError(() => crossTenant),
        ),
    });
    return Decision.accept(state, decision.events);
  });

/**
 * Run one command against one instance, inside the caller's transaction:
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
 * `StoredStateInvalid` before the handler runs.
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
 * const program = Transaction.atomically(Aggregate.execute(Account, "a-1", new Open({ owner: "ada" })))
 *
 * const executed = Effect.runSync(
 *   program.pipe(Effect.provide(Testing.repository(Account).pipe(Layer.provideMerge(Testing.layer)))),
 * )
 * strictEqual(executed.version, 0n)
 * ```
 *
 * @category execution
 * @since 0.1.0
 */
export const execute = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  id: Id,
  command: Command,
): Effect.Effect<
  Executed<Id, State, Event>,
  | Rejection
  | AggregateNotFound
  | AggregateAlreadyExists
  | CrossTenantAccess
  | InstanceArchived
  | VersionConflict
  | StoredStateInvalid
  | TransientFailure,
  Repository.For<Name> | Outbox | InTransaction
> =>
  Effect.gen(function* () {
    const repository = yield* aggregate.Repository;
    const encodedId = yield* Schema.encodeEffect(aggregate.id)(id).pipe(Effect.orDie);
    const commit = yield* currentCommit;
    const current = yield* repository.load(id);
    const decision = yield* decide(
      aggregate,
      id,
      command,
      Option.map(current, (loaded) => loaded.state),
      commit,
    );
    if (Decision.isUnchanged(decision)) {
      // Only an update handler returns `Unchanged`, and it fails without an instance.
      const { state, version } = yield* Effect.fromOption(current).pipe(Effect.orDie);
      return { id, state, version, events: [] };
    }
    const { state } = decision;
    const version = yield* repository
      .save({
        id,
        expected: Option.map(current, (loaded) => loaded.version),
        state,
      })
      .pipe(
        Effect.catchTag("ConstraintViolated", (violation) =>
          Option.match(R.get(aggregate.constraints, violation.constraint), {
            onNone: () => Effect.die(violation),
            onSome: (reject) => Effect.fail(reject(violation, { id, state })),
          }),
        ),
      );
    if (Arr.isReadonlyArrayNonEmpty(decision.events)) {
      const outbox = yield* Outbox;
      const events = yield* encodeEvents(aggregate.events, decision.events);
      yield* outbox.record({ aggregate: aggregate.name, id: encodedId, version, events });
    }
    return { id, state, version, events: decision.events };
  });

/**
 * The commit a command made now would carry: the time from `Clock`, and the
 * ids of `Audit.CurrentActor` and `Tenancy.CurrentTenant` when they are
 * provided. {@link execute} decides with it; a host that keeps its own clock
 * replaces `at`.
 *
 * @category execution
 * @since 0.1.0
 */
export const currentCommit: Effect.Effect<Commit> = Effect.all(
  {
    at: DateTime.now,
    actor: Effect.map(
      Effect.serviceOption(CurrentActor),
      Option.map(({ id }) => id),
    ),
    tenant: Effect.map(
      Effect.serviceOption(CurrentTenant),
      Option.map(({ id }) => id),
    ),
  },
  { concurrency: 1 },
);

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
export const scopeLoaded = <Id, State>(
  aggregate: {
    readonly name: string;
    readonly id: Schema.Codec<Id, string>;
    readonly concerns: Option.Option<Concerns<State>>;
  },
  id: Id,
  loaded: Option.Option<Repository.Loaded<State>>,
): Effect.Effect<Option.Option<Repository.Loaded<State>>, CrossTenantAccess> =>
  Effect.gen(function* () {
    const stamped = Option.flatMap(
      Option.zipWith(aggregate.concerns, loaded, (concerns, { state }) => concerns.tenantOf(state)),
      (tenant) => tenant,
    );
    if (Option.isNone(stamped)) {
      return loaded;
    }
    const current = yield* Effect.serviceOption(CurrentTenant);
    if (Option.exists(current, ({ id: tenant }) => tenant === stamped.value)) {
      return loaded;
    }
    const encodedId = yield* Schema.encodeEffect(aggregate.id)(id).pipe(Effect.orDie);
    return yield* new CrossTenantAccess({ aggregate: aggregate.name, id: encodedId });
  });

/** Each aggregate's event codec, built once per `events` list rather than per command. */
const eventEncoders = new WeakMap<
  ReadonlyArray<MessageSchema<Tagged>>,
  (event: Tagged) => Effect.Effect<unknown, Schema.SchemaError>
>();

const encoderFor = (schemas: ReadonlyArray<MessageSchema<Tagged>>) =>
  Option.getOrElse(Option.fromUndefinedOr(eventEncoders.get(schemas)), () => {
    const encode = Schema.encodeEffect(Schema.toCodecJson(Schema.Union(schemas)));
    eventEncoders.set(schemas, encode);
    return encode;
  });

const encodeEvents = <Event extends Tagged>(
  schemas: ReadonlyArray<MessageSchema<Event>>,
  events: ReadonlyArray<Event>,
): Effect.Effect<ReadonlyArray<OutboxEvent>> => {
  const encode = encoderFor(schemas);
  return Effect.forEach(
    events,
    (event) =>
      encode(event).pipe(
        Effect.map((payload) => ({ _tag: event._tag, payload })),
        Effect.orDie,
      ),
    { concurrency: 1 },
  );
};
